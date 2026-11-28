use anchor_lang::prelude::*;
use anchor_lang::system_program;

declare_id!("ARotyuiq1hkafJvNyHXHFuWLeKmUVQX3uZ5hdQpw1y6P");

const TOTAL_BPS: u16 = 10_000;
const MAX_COLLABORATORS: usize = 5;

#[program]
pub mod soundsplit_solana {
    use super::*;

    pub fn initialize_track(
        ctx: Context<InitializeTrack>,
        track_id: String,
        title: String,
        audio_hash: [u8; 32],
        target_lamports: u64,
        fan_pool_bps: u16,
        collaborator_wallets: Vec<Pubkey>,
        collaborator_shares: Vec<u16>,
    ) -> Result<()> {
        require!(track_id.len() <= 32, ErrorCode::StringTooLong);
        require!(title.len() <= 64, ErrorCode::StringTooLong);
        require!(target_lamports > 0, ErrorCode::InvalidAmount);
        require!(
            !collaborator_wallets.is_empty()
                && collaborator_wallets.len() <= MAX_COLLABORATORS
                && collaborator_wallets.len() == collaborator_shares.len(),
            ErrorCode::InvalidCollaborators
        );

        let band_total_bps: u32 = collaborator_shares.iter().map(|&s| s as u32).sum();
        require!(
            band_total_bps + (fan_pool_bps as u32) == TOTAL_BPS as u32,
            ErrorCode::InvalidPercentageSum
        );

        let creator_key = ctx.accounts.creator.key();
        let mut collaborators = Vec::with_capacity(collaborator_wallets.len());
        let mut all_accepted = true;

        for (i, (wallet, share_bps)) in collaborator_wallets
            .iter()
            .copied()
            .zip(collaborator_shares.iter().copied())
            .enumerate()
        {
            require!(share_bps > 0, ErrorCode::InvalidPercentageSum);
            for prev_wallet in collaborator_wallets.iter().take(i) {
                require!(*prev_wallet != wallet, ErrorCode::DuplicateCollaborator);
            }

            let accepted = wallet == creator_key;
            if !accepted {
                all_accepted = false;
            }
            collaborators.push(Collaborator {
                wallet,
                share_bps,
                accepted,
            });
        }

        let track = &mut ctx.accounts.track;
        track.creator = creator_key;
        track.track_id = track_id;
        track.title = title;
        track.audio_hash = audio_hash;
        track.created_at = Clock::get()?.unix_timestamp;
        track.target_lamports = target_lamports;
        track.total_raised = 0;
        track.fan_pool_bps = fan_pool_bps;
        track.allocated_fan_bps = 0;
        track.is_active = all_accepted;
        track.collaborators = collaborators;
        track.bump = ctx.bumps.track;

        Ok(())
    }

    pub fn accept_split(ctx: Context<AcceptSplit>) -> Result<()> {
        let track = &mut ctx.accounts.track;
        let signer_key = ctx.accounts.collaborator.key();

        let mut found = false;
        for collab in track.collaborators.iter_mut() {
            if collab.wallet == signer_key {
                require!(!collab.accepted, ErrorCode::AlreadyAccepted);
                collab.accepted = true;
                found = true;
                break;
            }
        }
        require!(found, ErrorCode::NotACollaborator);

        if track.collaborators.iter().all(|c| c.accepted) {
            track.is_active = true;
        }

        Ok(())
    }

    pub fn contribute_and_distribute<'info>(
        ctx: Context<'info, ContributeAndDistribute<'info>>,
        amount: u64,
    ) -> Result<()> {
        let track_key = ctx.accounts.track.key();
        let fan_key = ctx.accounts.fan.key();
        let fan_receipt_bump = ctx.bumps.fan_receipt;
        let collaborator_count = ctx.accounts.track.collaborators.len();

        require!(ctx.accounts.track.is_active, ErrorCode::TrackNotActive);
        require!(amount > 0, ErrorCode::InvalidAmount);
        require!(
            ctx.remaining_accounts.len() == collaborator_count,
            ErrorCode::InvalidRemainingAccounts
        );

        let band_total_bps: u128 = ctx
            .accounts
            .track
            .collaborators
            .iter()
            .map(|c| c.share_bps as u128)
            .sum();
        require!(band_total_bps > 0, ErrorCode::InvalidPercentageSum);

        // 1. Calcular porcentaje ganado por el fan en u128 y acotar antes de convertir a u16
        let available_fan_bps: u128 = ctx
            .accounts
            .track
            .fan_pool_bps
            .checked_sub(ctx.accounts.track.allocated_fan_bps)
            .ok_or(ErrorCode::MathOverflow)? as u128;

        let raw_earned_bps: u128 = (amount as u128)
            .checked_mul(ctx.accounts.track.fan_pool_bps as u128)
            .ok_or(ErrorCode::MathOverflow)?
            .checked_div(ctx.accounts.track.target_lamports as u128)
            .ok_or(ErrorCode::MathOverflow)?;

        let capped_bps: u128 = raw_earned_bps
            .min(available_fan_bps)
            .min(u16::MAX as u128);

        let earned_bps: u16 =
            u16::try_from(capped_bps).map_err(|_| ErrorCode::MathOverflow)?;

        // 2. Reservar lamports reales del fan pool en la cuenta PDA `track`
        let fan_pool_lamports: u64 = u64::try_from(
            (amount as u128)
                .checked_mul(ctx.accounts.track.fan_pool_bps as u128)
                .ok_or(ErrorCode::MathOverflow)?
                .checked_div(TOTAL_BPS as u128)
                .ok_or(ErrorCode::MathOverflow)?,
        )
        .map_err(|_| ErrorCode::MathOverflow)?;

        if fan_pool_lamports > 0 {
            let reserve_ctx = CpiContext::new(
                system_program::ID,
                system_program::Transfer {
                    from: ctx.accounts.fan.to_account_info(),
                    to: ctx.accounts.track.to_account_info(),
                },
            );
            system_program::transfer(reserve_ctx, fan_pool_lamports)?;
        }

        let collaborator_pool_lamports: u64 = amount
            .checked_sub(fan_pool_lamports)
            .ok_or(ErrorCode::MathOverflow)?;

        // 3. Distribuir collaborator_pool_lamports entre los colaboradores
        let mut distributed_total: u64 = 0;
        let last_index = collaborator_count - 1;
        let collaborators_snapshot: Vec<Collaborator> =
            ctx.accounts.track.collaborators.clone();

        for (i, collab) in collaborators_snapshot.iter().enumerate() {
            let recipient_info = &ctx.remaining_accounts[i];
            require!(
                recipient_info.key() == collab.wallet,
                ErrorCode::WalletMismatch
            );

            let payout: u64 = if i == last_index {
                collaborator_pool_lamports
                    .checked_sub(distributed_total)
                    .ok_or(ErrorCode::MathOverflow)?
            } else {
                u64::try_from(
                    (collaborator_pool_lamports as u128)
                        .checked_mul(collab.share_bps as u128)
                        .ok_or(ErrorCode::MathOverflow)?
                        .checked_div(band_total_bps)
                        .ok_or(ErrorCode::MathOverflow)?,
                )
                .map_err(|_| ErrorCode::MathOverflow)?
            };

            if payout > 0 {
                let cpi_ctx = CpiContext::new(
                    system_program::ID,
                    system_program::Transfer {
                        from: ctx.accounts.fan.to_account_info(),
                        to: recipient_info.clone(),
                    },
                );
                system_program::transfer(cpi_ctx, payout)?;
                distributed_total = distributed_total
                    .checked_add(payout)
                    .ok_or(ErrorCode::MathOverflow)?;
            }
        }

        // 4. Actualizar estado del track y recibo del fan
        let track = &mut ctx.accounts.track;
        track.allocated_fan_bps = track
            .allocated_fan_bps
            .checked_add(earned_bps)
            .ok_or(ErrorCode::MathOverflow)?;
        track.total_raised = track
            .total_raised
            .checked_add(amount)
            .ok_or(ErrorCode::MathOverflow)?;

        let receipt = &mut ctx.accounts.fan_receipt;
        receipt.track = track_key;
        receipt.fan = fan_key;
        receipt.amount_contributed = receipt
            .amount_contributed
            .checked_add(amount)
            .ok_or(ErrorCode::MathOverflow)?;
        receipt.reward_share_bps = receipt
            .reward_share_bps
            .checked_add(earned_bps)
            .ok_or(ErrorCode::MathOverflow)?;
        if earned_bps > 0 {
            receipt.unlocked_perk = true;
        }
        receipt.bump = fan_receipt_bump;

        Ok(())
    }

    pub fn claim_fan_reward(ctx: Context<ClaimFanReward>) -> Result<()> {
        let track = &ctx.accounts.track;
        let receipt = &mut ctx.accounts.fan_receipt;

        require!(
            track.total_raised >= track.target_lamports,
            ErrorCode::GoalNotReached
        );
        require!(track.fan_pool_bps > 0, ErrorCode::InvalidPercentageSum);

        if receipt.reward_share_bps == 0 {
            return Ok(());
        }

        let fan_pool_lamports: u128 = (track.total_raised as u128)
            .checked_mul(track.fan_pool_bps as u128)
            .ok_or(ErrorCode::MathOverflow)?
            .checked_div(TOTAL_BPS as u128)
            .ok_or(ErrorCode::MathOverflow)?;

        let entitlement: u64 = u64::try_from(
            fan_pool_lamports
                .checked_mul(receipt.reward_share_bps as u128)
                .ok_or(ErrorCode::MathOverflow)?
                .checked_div(track.fan_pool_bps as u128)
                .ok_or(ErrorCode::MathOverflow)?,
        )
        .map_err(|_| ErrorCode::MathOverflow)?;

        let claimable: u64 = entitlement.saturating_sub(receipt.claimed_lamports);
        if claimable == 0 {
            return Ok(());
        }

        let track_info = ctx.accounts.track.to_account_info();
        let fan_info = ctx.accounts.fan.to_account_info();
        let rent_exempt_min = Rent::get()?.minimum_balance(track_info.data_len());
        let current_track_lamports = track_info.lamports();
        let max_withdrawable = current_track_lamports.saturating_sub(rent_exempt_min);

        require!(
            max_withdrawable >= claimable,
            ErrorCode::InsufficientPoolBalance
        );

        **track_info.try_borrow_mut_lamports()? = current_track_lamports
            .checked_sub(claimable)
            .ok_or(ErrorCode::MathOverflow)?;
        **fan_info.try_borrow_mut_lamports()? = fan_info
            .lamports()
            .checked_add(claimable)
            .ok_or(ErrorCode::MathOverflow)?;

        receipt.claimed_lamports = receipt
            .claimed_lamports
            .checked_add(claimable)
            .ok_or(ErrorCode::MathOverflow)?;

        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(track_id: String)]
pub struct InitializeTrack<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        init,
        payer = creator,
        space = TrackAccount::SPACE,
        seeds = [b"track", creator.key().as_ref(), track_id.as_bytes()],
        bump
    )]
    pub track: Account<'info, TrackAccount>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptSplit<'info> {
    pub collaborator: Signer<'info>,

    #[account(
        mut,
        seeds = [b"track", track.creator.as_ref(), track.track_id.as_bytes()],
        bump = track.bump
    )]
    pub track: Account<'info, TrackAccount>,
}

#[derive(Accounts)]
pub struct ContributeAndDistribute<'info> {
    #[account(mut)]
    pub fan: Signer<'info>,

    #[account(
        mut,
        seeds = [b"track", track.creator.as_ref(), track.track_id.as_bytes()],
        bump = track.bump
    )]
    pub track: Account<'info, TrackAccount>,

    #[account(
        init_if_needed,
        payer = fan,
        space = FanContribution::SPACE,
        seeds = [b"fan", track.key().as_ref(), fan.key().as_ref()],
        bump
    )]
    pub fan_receipt: Account<'info, FanContribution>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimFanReward<'info> {
    #[account(mut)]
    pub fan: Signer<'info>,

    #[account(
        mut,
        seeds = [b"track", track.creator.as_ref(), track.track_id.as_bytes()],
        bump = track.bump
    )]
    pub track: Account<'info, TrackAccount>,

    #[account(
        mut,
        seeds = [b"fan", track.key().as_ref(), fan.key().as_ref()],
        bump = fan_receipt.bump,
        has_one = fan,
        constraint = fan_receipt.track == track.key() @ ErrorCode::InvalidTrackReceipt
    )]
    pub fan_receipt: Account<'info, FanContribution>,
}

#[account]
pub struct TrackAccount {
    pub creator: Pubkey,
    pub track_id: String,
    pub title: String,
    pub audio_hash: [u8; 32],
    pub created_at: i64,
    pub target_lamports: u64,
    pub total_raised: u64,
    pub fan_pool_bps: u16,
    pub allocated_fan_bps: u16,
    pub is_active: bool,
    pub collaborators: Vec<Collaborator>,
    pub bump: u8,
}

impl TrackAccount {
    pub const SPACE: usize = 8  // discriminator
        + 32                    // creator
        + (4 + 32)              // track_id
        + (4 + 64)              // title
        + 32                    // audio_hash
        + 8                     // created_at
        + 8                     // target_lamports
        + 8                     // total_raised
        + 2                     // fan_pool_bps
        + 2                     // allocated_fan_bps
        + 1                     // is_active
        + (4 + MAX_COLLABORATORS * Collaborator::SPACE)
        + 1;                    // bump
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Collaborator {
    pub wallet: Pubkey,
    pub share_bps: u16,
    pub accepted: bool,
}

impl Collaborator {
    pub const SPACE: usize = 32 + 2 + 1;
}

#[account]
pub struct FanContribution {
    pub track: Pubkey,
    pub fan: Pubkey,
    pub amount_contributed: u64,
    pub reward_share_bps: u16,
    pub unlocked_perk: bool,
    pub claimed_lamports: u64,
    pub bump: u8,
}

impl FanContribution {
    pub const SPACE: usize = 8 + 32 + 32 + 8 + 2 + 1 + 8 + 1;
}

#[error_code]
pub enum ErrorCode {
    #[msg("Texto demasiado largo.")]
    StringTooLong,
    #[msg("Monto inválido.")]
    InvalidAmount,
    #[msg("Lista de colaboradores inválida.")]
    InvalidCollaborators,
    #[msg("Los porcentajes deben sumar exactamente 10000 bps (100%).")]
    InvalidPercentageSum,
    #[msg("El colaborador ya aceptó el acuerdo.")]
    AlreadyAccepted,
    #[msg("La billetera no pertenece a un colaborador del acuerdo.")]
    NotACollaborator,
    #[msg("El acuerdo aún no ha sido aceptado por todos los colaboradores.")]
    TrackNotActive,
    #[msg("Las cuentas de destino no coinciden con los colaboradores.")]
    InvalidRemainingAccounts,
    #[msg("La billetera destino no coincide con el colaborador registrado.")]
    WalletMismatch,
    #[msg("Error aritmético (overflow/underflow).")]
    MathOverflow,
    #[msg("No se permiten colaboradores duplicados.")]
    DuplicateCollaborator,
    #[msg("Aún no se ha alcanzado la meta de recaudación para reclamar.")]
    GoalNotReached,
    #[msg("Saldo insuficiente en el pool respetando la renta mínima.")]
    InsufficientPoolBalance,
    #[msg("El recibo no corresponde a este track.")]
    InvalidTrackReceipt,
}