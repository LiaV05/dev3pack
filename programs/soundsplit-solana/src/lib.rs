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

        for (wallet, share_bps) in collaborator_wallets
            .into_iter()
            .zip(collaborator_shares.into_iter())
        {
            require!(share_bps > 0, ErrorCode::InvalidPercentageSum);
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
        let track = &mut ctx.accounts.track;
        require!(track.is_active, ErrorCode::TrackNotActive);
        require!(amount > 0, ErrorCode::InvalidAmount);
        require!(
            ctx.remaining_accounts.len() == track.collaborators.len(),
            ErrorCode::InvalidRemainingAccounts
        );

        // 1. Calcular porcentaje ganado por el fan según su aporte respecto a la meta
        let available_fan_bps = track
            .fan_pool_bps
            .checked_sub(track.allocated_fan_bps)
            .ok_or(ErrorCode::MathOverflow)?;

        let raw_earned_bps = (amount as u128)
            .checked_mul(track.fan_pool_bps as u128)
            .ok_or(ErrorCode::MathOverflow)?
            .checked_div(track.target_lamports as u128)
            .ok_or(ErrorCode::MathOverflow)? as u16;

        let earned_bps = raw_earned_bps.min(available_fan_bps);

        track.allocated_fan_bps = track
            .allocated_fan_bps
            .checked_add(earned_bps)
            .ok_or(ErrorCode::MathOverflow)?;
        track.total_raised = track
            .total_raised
            .checked_add(amount)
            .ok_or(ErrorCode::MathOverflow)?;

        // 2. Actualizar recibo del fan (derecho a porcentaje + desbloqueo de contenido exclusivo)
        let receipt = &mut ctx.accounts.fan_receipt;
        receipt.track = track.key();
        receipt.fan = ctx.accounts.fan.key();
        receipt.amount_contributed = receipt
            .amount_contributed
            .checked_add(amount)
            .ok_or(ErrorCode::MathOverflow)?;
        receipt.reward_share_bps = receipt
            .reward_share_bps
            .checked_add(earned_bps)
            .ok_or(ErrorCode::MathOverflow)?;
        receipt.unlocked_perk = true;
        receipt.bump = ctx.bumps.fan_receipt;

        // 3. Distribuir el aporte proporcionalmente entre los colaboradores de la banda
        let band_total_bps: u128 = track
            .collaborators
            .iter()
            .map(|c| c.share_bps as u128)
            .sum();
        require!(band_total_bps > 0, ErrorCode::InvalidPercentageSum);

        let mut distributed_total: u64 = 0;
        let last_index = track.collaborators.len() - 1;

        for (i, collab) in track.collaborators.iter().enumerate() {
            let recipient_info = &ctx.remaining_accounts[i];
            require!(
                recipient_info.key() == collab.wallet,
                ErrorCode::WalletMismatch
            );

            let payout = if i == last_index {
                // El último recibe el remanente exacto para no perder lamports por redondeo
                amount
                    .checked_sub(distributed_total)
                    .ok_or(ErrorCode::MathOverflow)?
            } else {
                (amount as u128)
                    .checked_mul(collab.share_bps as u128)
                    .ok_or(ErrorCode::MathOverflow)?
                    .checked_div(band_total_bps)
                    .ok_or(ErrorCode::MathOverflow)? as u64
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
    pub bump: u8,
}

impl FanContribution {
    pub const SPACE: usize = 8 + 32 + 32 + 8 + 2 + 1 + 1;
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
}