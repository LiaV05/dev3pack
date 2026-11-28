use anchor_lang::prelude::Pubkey;

const TOTAL_BPS: u16 = 10_000;

fn compute_earned_bps(
    amount: u64,
    target_lamports: u64,
    fan_pool_bps: u16,
    allocated_fan_bps: u16,
) -> Result<u16, &'static str> {
    let available_fan_bps = fan_pool_bps
        .checked_sub(allocated_fan_bps)
        .ok_or("underflow")? as u128;

    let raw_earned_bps = (amount as u128)
        .checked_mul(fan_pool_bps as u128)
        .ok_or("overflow")?
        .checked_div(target_lamports as u128)
        .ok_or("div_zero")?;

    let capped = raw_earned_bps
        .min(available_fan_bps)
        .min(u16::MAX as u128);

    u16::try_from(capped).map_err(|_| "cast_u16")
}

fn split_fan_and_collaborator_lamports(
    amount: u64,
    fan_pool_bps: u16,
) -> Result<(u64, u64), &'static str> {
    let fan_pool_lamports = u64::try_from(
        (amount as u128)
            .checked_mul(fan_pool_bps as u128)
            .ok_or("overflow")?
            .checked_div(TOTAL_BPS as u128)
            .ok_or("div_zero")?,
    )
    .map_err(|_| "cast_u64")?;

    let collaborator_pool_lamports = amount
        .checked_sub(fan_pool_lamports)
        .ok_or("underflow")?;

    Ok((fan_pool_lamports, collaborator_pool_lamports))
}

#[test]
fn test_program_id_is_set() {
    assert_ne!(soundsplit_solana::id(), Pubkey::default());
}

#[test]
fn test_earned_bps_caps_without_u16_overflow() {
    // Aporte enorme respecto a la meta no debe desbordar u16
    let earned = compute_earned_bps(u64::MAX / 4, 1, 2_000, 0).unwrap();
    assert_eq!(earned, 2_000);
}

#[test]
fn test_zero_earned_bps_does_not_unlock_perk() {
    // Meta muy alta frente a aporte pequeño da 0 bps -> perk bloqueado
    let earned = compute_earned_bps(1, 10_000_000_000, 2_000, 0).unwrap();
    let unlocked_perk = earned > 0;
    assert_eq!(earned, 0);
    assert!(!unlocked_perk);
}

#[test]
fn test_fan_pool_lamports_are_separated_from_collaborators() {
    let (fan_lamports, collab_lamports) =
        split_fan_and_collaborator_lamports(100_000_000, 2_000).unwrap();
    assert_eq!(fan_lamports, 20_000_000);
    assert_eq!(collab_lamports, 80_000_000);
    assert_eq!(fan_lamports + collab_lamports, 100_000_000);
}