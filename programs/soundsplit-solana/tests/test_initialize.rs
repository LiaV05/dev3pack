use anchor_lang::prelude::Pubkey;

#[test]
fn test_program_id_is_set() {
    assert_ne!(soundsplit_solana::id(), Pubkey::default());
}
