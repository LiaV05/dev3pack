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

fn compute_claimable_lamports(
    total_raised: u64,
    target_lamports: u64,
    fan_pool_bps: u16,
    reward_share_bps: u16,
    claimed_lamports: u64,
    track_lamports: u64,
    rent_exempt_min: u64,
) -> Result<u64, &'static str> {
    if total_raised < target_lamports {
        return Err("goal_not_reached");
    }
    if fan_pool_bps == 0 || reward_share_bps == 0 {
        return Ok(0);
    }

    let fan_pool_lamports = (total_raised as u128)
        .checked_mul(fan_pool_bps as u128)
        .ok_or("overflow")?
        .checked_div(TOTAL_BPS as u128)
        .ok_or("div_zero")?;

    let entitlement = u64::try_from(
        fan_pool_lamports
            .checked_mul(reward_share_bps as u128)
            .ok_or("overflow")?
            .checked_div(fan_pool_bps as u128)
            .ok_or("div_zero")?,
    )
    .map_err(|_| "cast_u64")?;

    let claimable = entitlement.saturating_sub(claimed_lamports);
    if claimable == 0 {
        return Ok(0);
    }

    let max_withdrawable = track_lamports.saturating_sub(rent_exempt_min);
    if max_withdrawable < claimable {
        return Err("insufficient_pool_balance");
    }

    Ok(claimable)
}

#[test]
fn test_program_id_is_set() {
    assert_ne!(soundsplit_solana::id(), Pubkey::default());
}

#[test]
fn test_earned_bps_caps_without_u16_overflow() {
    let earned = compute_earned_bps(u64::MAX / 4, 1, 2_000, 0).unwrap();
    assert_eq!(earned, 2_000);
}

#[test]
fn test_zero_earned_bps_does_not_unlock_perk() {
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

#[test]
fn test_claim_gated_until_target_reached() {
    let err = compute_claimable_lamports(
        50_000_000,
        100_000_000,
        2_000,
        400,
        0,
        20_000_000,
        1_000_000,
    )
    .unwrap_err();
    assert_eq!(err, "goal_not_reached");
}

#[test]
fn test_claim_proportional_dust_and_incremental_claims() {
    // Aporte 1: 60M lamports sobre meta 100M con pool 2000 bps -> 1200 bps
    let bps_1 = compute_earned_bps(60_000_000, 100_000_000, 2_000, 0).unwrap();
    assert_eq!(bps_1, 1_200);

    // Aporte 2: 40M lamports -> 800 bps (total 2000 bps)
    let bps_2 = compute_earned_bps(40_000_000, 100_000_000, 2_000, bps_1).unwrap();
    assert_eq!(bps_2, 800);
    let total_bps = bps_1 + bps_2;

    // Primer reclamo tras alcanzar meta: entitlement = 20M * 1200 / 2000 = 12M
    let first_claim = compute_claimable_lamports(
        100_000_000,
        100_000_000,
        2_000,
        bps_1,
        0,
        25_000_000,
        2_000_000,
    )
    .unwrap();
    assert_eq!(first_claim, 12_000_000);

    // Reintento inmediato sin nuevos aportes -> 0 (idempotente)
    let duplicate_claim = compute_claimable_lamports(
        100_000_000,
        100_000_000,
        2_000,
        bps_1,
        first_claim,
        25_000_000,
        2_000_000,
    )
    .unwrap();
    assert_eq!(duplicate_claim, 0);

    // Segundo reclamo incremental tras acumular los 2000 bps -> 8M restantes
    let second_claim = compute_claimable_lamports(
        100_000_000,
        100_000_000,
        2_000,
        total_bps,
        first_claim,
        25_000_000,
        2_000_000,
    )
    .unwrap();
    assert_eq!(second_claim, 8_000_000);
}

#[test]
fn test_claim_respects_rent_exempt_minimum() {
    let err = compute_claimable_lamports(
        100_000_000,
        100_000_000,
        2_000,
        1_000,
        0,
        11_000_000,
        3_000_000,
    )
    .unwrap_err();
    assert_eq!(err, "insufficient_pool_balance");
}