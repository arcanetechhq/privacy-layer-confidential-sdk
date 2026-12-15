import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}







export interface OutputNoteEventPayload {
  ciphertext: Buffer;
  ephemeral_x: Buffer;
  ephemeral_y: Buffer;
  output_index: u32;
  tag: Buffer;
}


export const Errors = {
  10001: {message:"NullifierUsed"},
  10002: {message:"InsufficientBalance"},
  10003: {message:"ProofVerificationFailed"},
  /**
   * Reserved: admin checks use OpenZeppelin `AccessControlError`. Do not reuse.
   */
  10004: {message:"OnlyAdmin"},
  10005: {message:"TreeAtCapacity"},
  10006: {message:"AssociationRootMismatch"},
  10007: {message:"InvalidPublicSignals"},
  10008: {message:"InvalidTokenAmount"},
  /**
   * Proof `state_root` is not in the recent root history window.
   */
  10009: {message:"UnknownRoot"},
  /**
   * Exactly one output commitment is non-zero; only zero/zero or two non-zero outputs are allowed.
   */
  10010: {message:"InvalidCommitmentPair"},
  /**
   * Stored Merkle frontier length does not match tree depth (corrupt or outdated storage layout).
   */
  10011: {message:"InvalidMerkleFrontier"},
  /**
   * KYT passage registry is not configured (required for the current layout).
   */
  10012: {message:"KytRegistryMissing"},
  /**
   * Reserved (H1): on-chain application audit-key allowlist removed. Do not reuse.
   */
  10013: {message:"UnknownAuditPublicKey"},
  /**
   * Reserved (H1): on-chain application audit-key allowlist removed. Do not reuse.
   */
  10014: {message:"InvalidAuditPublicKey"},
  /**
   * No `ZkConfig` is registered for the requested nonce.
   */
  10015: {message:"ZkConfigNotFound"},
  /**
   * The `ZkConfig` for the requested nonce has been deprecated by the admin.
   */
  10016: {message:"ZkConfigDeprecated"},
  /**
   * `add_zk_config` was called with a `nonce` that already has a config registered.
   */
  10017: {message:"ZkConfigAlreadyExists"},
  /**
   * `add_zk_config` shape parameters are inconsistent (odd `n_outs`, insufficient
   * `n_audit_slots`, an `audit_offset`/`output_note_offset` that doesn't match the
   * formula-derived value, or a VK whose `ic` length doesn't match the shape).
   */
  10018: {message:"InvalidZkConfig"},
  /**
   * `__constructor` was called with `tree_depth > MAX_TREE_DEPTH`.
   */
  10019: {message:"InvalidTreeDepth"},
  /**
   * Duplicate nullifier hashes appear in a single `transact` public-signal vector (C3).
   */
  10020: {message:"DuplicateNullifier"},
  /**
   * Calldata escrow recipient does not match the public-signal escrow limbs.
   */
  10021: {message:"EscrowRecipientMismatch"},
  /**
   * A sweep (non-zero public escrow recipient) requires a registry record for that account.
   */
  10022: {message:"SweepRequiresRegisteredRecipient"},
  /**
   * Recomputed commitment does not match the stored leaf.
   */
  10023: {message:"NoteNotInTree"},
  /**
   * Registry owner of the note public key is not `to`.
   */
  10024: {message:"PublicOutputOwnerMismatch"},
  /**
   * Public output opening is not a positive registered-owner note.
   */
  10025: {message:"InvalidPublicOutput"},
  /**
   * Destination address is on the blocklist.
   */
  10026: {message:"UserBlocked"},
  /**
   * The registry record is newer than the configured public-output unfreeze period.
   */
  10027: {message:"PublicOutputKeyFrozen"},
  /**
   * `Poseidon2(PNKC, nk)`, the note's Nullifier Key Commitment, and the registry's differ.
   */
  10028: {message:"NullifierKeyMismatch"}
}


/**
 * Ephemeral BabyJubJub / ECDH point (not hashed into the Merkle tree).
 */
export interface EphemeralKeyCoords {
  x: Buffer;
  y: Buffer;
}




/**
 * Admin-managed, nonce-keyed ZK circuit configuration: verification key plus every dynamic
 * shape parameter of the `Transaction(...)` circuit instantiation used to verify a `transact`
 * call for that nonce (see `circuits/main.circom` / `libs/zk::ZkLayoutParams`).
 */
export interface ZkConfig {
  audit_offset: u32;
  deprecated: boolean;
  n_audit_slots: u32;
  n_ins: u32;
  n_outs: u32;
  note_audit_len: u32;
  note_output_len: u32;
  output_note_offset: u32;
  public_n_inputs: u32;
  public_n_outputs: u32;
  vk_bytes: Buffer;
}




/**
 * Plaintext opening of one pool note. Field elements are 32-byte big-endian `Fr` values.
 */
export interface NoteOpening {
  application_id: Buffer;
  asset_hi: Buffer;
  asset_lo: Buffer;
  nk_commit: Buffer;
  nullifier: Buffer;
  owner_mode: Buffer;
  owner_pub_x: Buffer;
  owner_pub_y: Buffer;
  secret: Buffer;
  value: Buffer;
}


export interface KytPassageAuthorization {
  expiration_ledger: u32;
  signature: Buffer;
}

export const UpgradeError = {
  14001: {message:"UpgradesDisabled"},
  14002: {message:"MigrationInProgress"},
  14003: {message:"MigrationNotActive"},
  14004: {message:"MigrationIncomplete"},
  14005: {message:"MigrationRootMismatch"},
  14006: {message:"InvalidMigrationVersion"},
  14007: {message:"RenounceDuringMigration"}
}

export const RoleTransferError = {
  2200: {message:"NoPendingTransfer"},
  2201: {message:"InvalidLiveUntilLedger"},
  2202: {message:"InvalidPendingAccount"},
  2203: {message:"TransferExpired"}
}





export const AccessControlError = {
  2000: {message:"Unauthorized"},
  2001: {message:"AdminNotSet"},
  2002: {message:"IndexOutOfBounds"},
  2003: {message:"AdminRoleNotFound"},
  2004: {message:"RoleCountIsNotZero"},
  2005: {message:"RoleNotFound"},
  2006: {message:"AdminAlreadySet"},
  2007: {message:"RoleNotHeld"},
  2008: {message:"RoleIsEmpty"},
  2009: {message:"TransferInProgress"},
  2010: {message:"MaxRolesExceeded"}
}





export interface Client {
  /**
   * Construct and simulate a blocked transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether `account` is blocked from public output.
   */
  blocked: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Replaces this contract's WASM. The new code takes effect after this
   * invocation completes. Fails once [`Self::disable_upgrades`] has run, and
   * while a migration is in progress.
   * 
   * When `start_migration` is set, this call also opens a migration to
   * [`upgrade::TO_VERSION`] and resets the copy cursors before the new code
   * is scheduled. The `upgrade` role is sufficient; the pause is already
   * stored when the new WASM becomes live.
   */
  upgrade: ({new_wasm_hash, start_migration, operator}: {new_wasm_hash: Buffer, start_migration: boolean, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a has_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns `Some(index)` if the account has the specified role,
   * where `index` is the position of the account for that role,
   * and can be used to query [`AccessControl::get_role_member()`].
   * Returns `None` if the account does not have the specified role.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `account` - The account to check.
   * * `role` - The role to check for.
   */
  has_role: ({account, role}: {account: string, role: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<u32>>>

  /**
   * Construct and simulate a transact transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Single entrypoint: verifies `circuits/main.circom` Groth16 proof and public signals, checks
   * tree root and nullifiers, appends new output commitments (with ephemeral keys, not in Merkle),
   * then applies public token deposits / withdrawals: `publicDepositedAssets` + `publicDeposits`
   * pull from `from`, and `publicWithdrawnAssets` + `publicWithdrawals` send to the Stellar
   * account from `withdrawAddressHi` / `withdrawAddressLo`.
   * 
   * The proof-bound escrow recipient reconstructed from public signals is the only
   * authorization subject. Both limbs zero means a non-sweep: both sweep output owner
   * coordinates must also be zero. A nonzero pair is a sweep: that account must
   * `require_auth()` (host account credentials, so multisig and rotated signers work; a
   * revoked key cannot), must already have a private address in the registry, and both
   * sweep output owner coordinates must equal that registry key.
   * 
   * Asset ids: Stellar **contract** token `C...` addresses encoded as two field elements (same 32-byte
   * split as account keys — see `cir
   */
  transact: ({from, nonce, proof_bytes, pub_signals_bytes, ciphertext_bytes, kyt_authorization}: {from: string, nonce: u64, proof_bytes: Buffer, pub_signals_bytes: Buffer, ciphertext_bytes: Buffer, kyt_authorization: Option<KytPassageAuthorization>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the admin account.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   */
  get_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a block_user transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Blocks `user` from public output. `operator` must hold the `block_user` role.
   */
  block_user: ({user, operator}: {user: string, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a grant_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Grants a role to an account.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `account` - The account to grant the role to.
   * * `role` - The role to grant.
   * * `caller` - The address of the caller, must be the admin or have the
   * `RoleAdmin` for the `role`.
   * 
   * # Errors
   * 
   * * [`AccessControlError::Unauthorized`] - If the caller does not have
   * enough privileges.
   * * [`AccessControlError::MaxRolesExceeded`] - If adding a new role would
   * exceed the maximum allowed number of roles.
   * 
   * # Events
   * 
   * * topics - `["role_granted", role: Symbol, account: Address]`
   * * data - `[caller: Address]`
   */
  grant_role: ({account, role, caller}: {account: string, role: string, caller: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a revoke_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Revokes a role from an account.
   * To revoke the caller's own role, use
   * [`AccessControl::renounce_role()`] instead.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `account` - The account to revoke the role from.
   * * `role` - The role to revoke.
   * * `caller` - The address of the caller, must be the admin or has the
   * `RoleAdmin` for the `role`.
   * 
   * # Errors
   * 
   * * [`AccessControlError::Unauthorized`] - If the `caller` does not have
   * enough privileges.
   * * [`AccessControlError::RoleNotHeld`] - If the `account` doesn't have
   * the role.
   * * [`AccessControlError::RoleIsEmpty`] - If the role has no members.
   * 
   * # Events
   * 
   * * topics - `["role_revoked", role: Symbol, account: Address]`
   * * data - `[caller: Address]`
   */
  revoke_role: ({account, role, caller}: {account: string, role: string, caller: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_registry transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_registry: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a set_registry transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_registry: ({registry, operator}: {registry: string, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a unblock_user transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Removes `user` from the blocklist. `operator` must hold the `unblock_user` role.
   */
  unblock_user: ({user, operator}: {user: string, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a add_zk_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registers a new per-nonce ZK circuit configuration (VK + full circuit shape). Requires
   * the `add_zk_config` role; fails if `nonce` already has a config. Validates `n_outs` is even (leaves are inserted
   * pairwise via `PairwiseLeanIMT::insert_two`), `n_audit_slots >= n_ins + n_outs`, that
   * `audit_offset`/`output_note_offset` match the formula-derived layout, and that the VK's
   * `ic` length matches the resulting total public-signal count.
   */
  add_zk_config: ({nonce, vk_bytes, n_ins, n_outs, public_n_inputs, public_n_outputs, n_audit_slots, note_audit_len, audit_offset, note_output_len, output_note_offset, operator}: {nonce: u64, vk_bytes: Buffer, n_ins: u32, n_outs: u32, public_n_inputs: u32, public_n_outputs: u32, n_audit_slots: u32, note_audit_len: u32, audit_offset: u32, note_output_len: u32, output_note_offset: u32, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_zk_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Reads a registered ZK config (extending its persistent TTL), or `None` if absent.
   */
  get_zk_config: ({nonce}: {nonce: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<ZkConfig>>>

  /**
   * Construct and simulate a is_known_root transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns true if `root` appears in the recent root history (ring buffer).
   * All-zero bytes are never accepted.
   */
  is_known_root: ({root}: {root: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a migrate_range transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Copies up to `max_items` leaves, then the frontier, then root-history
   * slots. Missing null-like gaps in the root ring are skipped. Re-calling
   * continues from the stored cursor.
   */
  migrate_range: ({max_items}: {max_items: u32}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a public_output transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Withdraw one note to its registered owner without a Groth16 proof.
   * `Poseidon2(PNKC, nk)` must equal both `note.nk_commit` and the registry record of `to`;
   * the consumed Nullifier Hash is the one `transact` would publish for the same note.
   * `to` must be the registry owner of `owner_pub`, the registration must be at least
   * `public_output_unfreeze_ledgers` old, `to` must not be blocked, and `to` must authorize the call.
   * Revealing `nk` links every spend under that private address.
   */
  public_output: ({note, leaf_index, to, nk}: {note: NoteOpening, leaf_index: u32, to: string, nk: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a renounce_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  renounce_role: ({role, caller}: {role: string, caller: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_role_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the admin role for a specific role.
   * If no admin role is explicitly set, returns `None`.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `role` - The role to query the admin role for.
   */
  get_role_admin: ({role}: {role: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a renounce_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Allows the current admin to renounce their role, making the contract
   * permanently admin-less. This is useful for decentralization purposes
   * or when the admin role is no longer needed. Once the admin is
   * renounced, it cannot be reinstated.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * 
   * # Errors
   * 
   * * [`AccessControlError::AdminNotSet`] - If no admin account is set.
   * 
   * # Events
   * 
   * * topics - `["admin_renounced", admin: Address]`
   * * data - `[]`
   * 
   * # Notes
   * 
   * * Authorization for the current admin is required.
   */
  renounce_admin: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_role_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets `admin_role` as the admin role of `role`.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `role` - The role to set the admin for.
   * * `admin_role` - The new admin role.
   * 
   * # Events
   * 
   * * topics - `["role_admin_changed", role: Symbol]`
   * * data - `[previous_admin_role: Symbol, new_admin_role: Symbol]`
   * 
   * # Errors
   * 
   * * [`AccessControlError::AdminNotSet`] - If admin account is not set.
   * 
   * # Notes
   * 
   * * Authorization for the current admin is required.
   */
  set_role_admin: ({role, admin_role}: {role: string, admin_role: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a abort_migration transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Lifts the pause without bumping the schema. Copied keys stay unread.
   */
  abort_migration: ({operator}: {operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a begin_migration transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pauses user and admin mutations and opens a batched copy into the
   * migration namespace. `to_version` must be the current schema plus one.
   */
  begin_migration: ({to_version, operator}: {to_version: u32, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_commitments transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Gets all commitments (leaves) in the merkle tree. Read-only view helper (not called from
   * `transact`/`add_zk_config` or any other state-mutating entrypoint) intended for off-chain
   * simulation/queries; its cost scales with `count`, which grows with real pool usage rather
   * than with a single caller-controlled input, so it does not let one transaction consume a
   * disproportionate share of a block's resources the way an admin/user-controlled shape
   * parameter would. Acknowledged `dos-unbounded-operation` finding.
   * 
   * `leaves` is a local in-memory `Vec` (`vec![&env]`), not persistent contract storage, so
   * there is no storage-side access-control concern in the `push_back` below either;
   * acknowledged `dos-unexpected-revert-with-storage` false positive. Both acknowledgments are
   * function-level because neither detector respects a `#[allow]` placed on the loop/statement
   * itself.
   */
  get_commitments: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Buffer>>>

  /**
   * Construct and simulate a get_merkle_root transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Gets the current merkle root of the commitment tree.
   */
  get_merkle_root: (options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

  /**
   * Construct and simulate a get_role_member transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the account at the specified index for a given role.
   * 
   * A function to get all members of a role is not provided because that
   * would be unbounded. To enumerate all members of a role, use
   * [`AccessControl::get_role_member_count()`] to get the total number of
   * members and then use [`AccessControl::get_role_member()`] to retrieve
   * each member one by one.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `role` - The role to query.
   * * `index` - The index of the account to retrieve.
   * 
   * # Errors
   * 
   * * [`AccessControlError::IndexOutOfBounds`] - If the index is out of
   * bounds for the role's member list.
   */
  get_role_member: ({role, index}: {role: string, index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a disable_upgrades transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Permanently disables WASM replacement. Operational admin calls stay
   * available. Cannot be undone, and cannot run during a migration.
   */
  disable_upgrades: ({operator}: {operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_kyt_registry transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_kyt_registry: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a get_merkle_depth transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Gets the current depth of the merkle tree
   */
  get_merkle_depth: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a is_on_block_list transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether `account` is on the public-output block list.
   */
  is_on_block_list: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a set_kyt_registry transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_kyt_registry: ({kyt_registry, operator}: {kyt_registry: string, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a upgrades_enabled transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  upgrades_enabled: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a get_token_balance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Token balance held by this contract for a Stellar asset contract (`C...`).
   */
  get_token_balance: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a is_block_operator transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether `account` holds the `block_user` role.
   */
  is_block_operator: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a finalize_migration transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Bumps the schema version and lifts the pause after the leaf replay root
   * matches the stored Merkle root and the range cursor is finished.
   */
  finalize_migration: ({operator}: {operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_existing_roles transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns a vector containing all existing roles.
   * Defaults to empty vector if no roles exist.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * 
   * # Notes
   * 
   * This function returns all roles that currently have at least one member.
   * The maximum number of roles is limited by [`MAX_ROLES`].
   */
  get_existing_roles: (options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a get_leaf_ephemeral transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Ephemeral key (x, y) for a leaf index, if present.
   */
  get_leaf_ephemeral: ({leaf_index}: {leaf_index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Option<EphemeralKeyCoords>>>

  /**
   * Construct and simulate a get_migrated_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_migrated_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_schema_version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_schema_version: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a migrate_nullifiers transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Copies nullifier flags for the supplied hashes. Unknown hashes and
   * repeats are no-ops. The caller does not supply the stored value.
   */
  migrate_nullifiers: ({nullifiers}: {nullifiers: Array<Buffer>}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a deprecate_zk_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Marks a registered ZK config as deprecated; subsequent `transact` calls referencing this
   * `nonce` fail with [`Error::ZkConfigDeprecated`]. Requires the `deprecate_zk_config` role.
   */
  deprecate_zk_config: ({nonce, operator}: {nonce: u64, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_output_unfreeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_output_unfreeze: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a is_unblock_operator transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether `account` holds the `unblock_user` role.
   */
  is_unblock_operator: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a set_output_unfreeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Replaces the public-output unfreeze length. `operator` must hold
   * `set_public_output_unfreeze`. Zero allows `public_output` immediately.
   * The entrypoint name is shorter than the role: Soroban limits exported
   * function names to 32 characters.
   */
  set_output_unfreeze: ({ledgers, operator}: {ledgers: u32, operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a transfer_admin_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Initiates the admin role transfer.
   * Admin privileges for the current admin are not revoked until the
   * recipient accepts the transfer.
   * Overrides the previous pending transfer if there is one.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `new_admin` - The account to transfer the admin privileges to.
   * * `live_until_ledger` - The ledger number at which the pending transfer
   * expires. If `live_until_ledger` is `0`, the pending transfer is
   * cancelled. `live_until_ledger` argument is implicitly bounded by the
   * maximum allowed TTL extension for a temporary storage entry and
   * specifying a higher value will cause the code to panic.
   * 
   * # Errors
   * 
   * * [`crate::role_transfer::RoleTransferError::NoPendingTransfer`] - If
   * trying to cancel a transfer that doesn't exist.
   * * [`crate::role_transfer::RoleTransferError::InvalidLiveUntilLedger`] -
   * If the specified ledger is in the past.
   * * [`crate::role_transfer::RoleTransferError::InvalidPendingAccount`] -
   * If the specified pending account is not the same as the provided `new`
   * address.
   * 
   */
  transfer_admin_role: ({new_admin, live_until_ledger}: {new_admin: string, live_until_ledger: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_commitment_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Gets the number of commitments (leaves) in the merkle tree
   */
  get_commitment_count: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a accept_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Completes the 2-step admin transfer.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * 
   * # Events
   * 
   * * topics - `["admin_transfer_completed", new_admin: Address]`
   * * data - `[previous_admin: Address]`
   * 
   * # Errors
   * 
   * * [`crate::role_transfer::RoleTransferError::NoPendingTransfer`] - If
   * there is no pending transfer to accept.
   * * [`AccessControlError::AdminNotSet`] - If admin account is not set.
   */
  accept_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_pairwise_frontier transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Filled-subtree frontier after the last pairwise insert (reload on the next deposit).
   */
  get_pairwise_frontier: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Buffer>>>

  /**
   * Construct and simulate a get_role_member_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the total number of accounts that have the specified role.
   * If the role does not exist, returns 0.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `role` - The role to get the count for.
   */
  get_role_member_count: ({role}: {role: string}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_public_slot_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `publicNInputs` / `publicNOutputs` for the nonce-`0` ("standard") ZK config.
   * Panics with [`Error::ZkConfigNotFound`] when nonce `0` is unregistered. Prefer
   * [`Self::get_zk_config`] for a specific nonce.
   */
  get_public_slot_config: (options?: MethodOptions) => Promise<AssembledTransaction<readonly [u32, u32]>>

  /**
   * Construct and simulate a is_nulifier_hash_consumed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns true if the given nullifier hash has already been consumed (used in a withdrawal).
   */
  is_nulifier_hash_consumed: ({hash}: {hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {tree_depth, admin, upgrader, public_output_unfreeze_ledgers}: {tree_depth: u32, admin: string, upgrader: string, public_output_unfreeze_ledgers: u32},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({tree_depth, admin, upgrader, public_output_unfreeze_ledgers}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABQAAAD5FbWl0dGVkIG9uY2UgcGVyIGB0cmFuc2FjdGAgYWZ0ZXIgdGhlIEtZVCBwYXNzYWdlIGlzIHJlcXVpcmVkLgAAAAAAAAAAABJLeXRQYXNzYWdlVHJhbnNhY3QAAAAAAAIAAAAFYXVkaXQAAAAAAAALa3l0X3Bhc3NhZ2UAAAAAAgAAAAAAAAAKcGFzc2FnZV9pZAAAAAAD7gAAACAAAAABAAAAAAAAABJwdWJsaWNfc2lnbmFsX2hhc2gAAAAAA+4AAAAgAAAAAAAAAAA=",
        "AAAABQAAAAAAAAAAAAAAE091dHB1dE5vdGVFbmNyeXB0ZWQAAAAAAgAAAAVhdWRpdAAAAAAAAAtvdXRwdXRfbm90ZQAAAAACAAAAAAAAAA9jb21taXRtZW50X2hhc2gAAAAD7gAAACAAAAABAAAAAAAAAAdwYXlsb2FkAAAAB9AAAAAWT3V0cHV0Tm90ZUV2ZW50UGF5bG9hZAAAAAAAAAAAAAA=",
        "AAAAAQAAAAAAAAAAAAAAFk91dHB1dE5vdGVFdmVudFBheWxvYWQAAAAAAAUAAAAAAAAACmNpcGhlcnRleHQAAAAAAA4AAAAAAAAAC2VwaGVtZXJhbF94AAAAA+4AAAAgAAAAAAAAAAtlcGhlbWVyYWxfeQAAAAPuAAAAIAAAAAAAAAAMb3V0cHV0X2luZGV4AAAABAAAAAAAAAADdGFnAAAAA+4AAAAg",
        "AAAABQAAAAAAAAAAAAAAD1B1YmxpY1dpdGhkcmF3bgAAAAABAAAAEHB1YmxpY193aXRoZHJhd24AAAADAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAAAAAAAAVhc3NldAAAAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAAAAAAADhSZXR1cm5zIHdoZXRoZXIgYGFjY291bnRgIGlzIGJsb2NrZWQgZnJvbSBwdWJsaWMgb3V0cHV0LgAAAAdibG9ja2VkAAAAAAEAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAAB",
        "AAAAAAAAAaZSZXBsYWNlcyB0aGlzIGNvbnRyYWN0J3MgV0FTTS4gVGhlIG5ldyBjb2RlIHRha2VzIGVmZmVjdCBhZnRlciB0aGlzCmludm9jYXRpb24gY29tcGxldGVzLiBGYWlscyBvbmNlIFtgU2VsZjo6ZGlzYWJsZV91cGdyYWRlc2BdIGhhcyBydW4sIGFuZAp3aGlsZSBhIG1pZ3JhdGlvbiBpcyBpbiBwcm9ncmVzcy4KCldoZW4gYHN0YXJ0X21pZ3JhdGlvbmAgaXMgc2V0LCB0aGlzIGNhbGwgYWxzbyBvcGVucyBhIG1pZ3JhdGlvbiB0bwpbYHVwZ3JhZGU6OlRPX1ZFUlNJT05gXSBhbmQgcmVzZXRzIHRoZSBjb3B5IGN1cnNvcnMgYmVmb3JlIHRoZSBuZXcgY29kZQppcyBzY2hlZHVsZWQuIFRoZSBgdXBncmFkZWAgcm9sZSBpcyBzdWZmaWNpZW50OyB0aGUgcGF1c2UgaXMgYWxyZWFkeQpzdG9yZWQgd2hlbiB0aGUgbmV3IFdBU00gYmVjb21lcyBsaXZlLgAAAAAAB3VwZ3JhZGUAAAAAAwAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAAAAAA9zdGFydF9taWdyYXRpb24AAAAAAQAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAA==",
        "AAAAAAAAAXJSZXR1cm5zIGBTb21lKGluZGV4KWAgaWYgdGhlIGFjY291bnQgaGFzIHRoZSBzcGVjaWZpZWQgcm9sZSwKd2hlcmUgYGluZGV4YCBpcyB0aGUgcG9zaXRpb24gb2YgdGhlIGFjY291bnQgZm9yIHRoYXQgcm9sZSwKYW5kIGNhbiBiZSB1c2VkIHRvIHF1ZXJ5IFtgQWNjZXNzQ29udHJvbDo6Z2V0X3JvbGVfbWVtYmVyKClgXS4KUmV0dXJucyBgTm9uZWAgaWYgdGhlIGFjY291bnQgZG9lcyBub3QgaGF2ZSB0aGUgc3BlY2lmaWVkIHJvbGUuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgYWNjb3VudGAgLSBUaGUgYWNjb3VudCB0byBjaGVjay4KKiBgcm9sZWAgLSBUaGUgcm9sZSB0byBjaGVjayBmb3IuAAAAAAAIaGFzX3JvbGUAAAACAAAAAAAAAAdhY2NvdW50AAAAABMAAAAAAAAABHJvbGUAAAARAAAAAQAAA+gAAAAE",
        "AAAAAAAABABTaW5nbGUgZW50cnlwb2ludDogdmVyaWZpZXMgYGNpcmN1aXRzL21haW4uY2lyY29tYCBHcm90aDE2IHByb29mIGFuZCBwdWJsaWMgc2lnbmFscywgY2hlY2tzCnRyZWUgcm9vdCBhbmQgbnVsbGlmaWVycywgYXBwZW5kcyBuZXcgb3V0cHV0IGNvbW1pdG1lbnRzICh3aXRoIGVwaGVtZXJhbCBrZXlzLCBub3QgaW4gTWVya2xlKSwKdGhlbiBhcHBsaWVzIHB1YmxpYyB0b2tlbiBkZXBvc2l0cyAvIHdpdGhkcmF3YWxzOiBgcHVibGljRGVwb3NpdGVkQXNzZXRzYCArIGBwdWJsaWNEZXBvc2l0c2AKcHVsbCBmcm9tIGBmcm9tYCwgYW5kIGBwdWJsaWNXaXRoZHJhd25Bc3NldHNgICsgYHB1YmxpY1dpdGhkcmF3YWxzYCBzZW5kIHRvIHRoZSBTdGVsbGFyCmFjY291bnQgZnJvbSBgd2l0aGRyYXdBZGRyZXNzSGlgIC8gYHdpdGhkcmF3QWRkcmVzc0xvYC4KClRoZSBwcm9vZi1ib3VuZCBlc2Nyb3cgcmVjaXBpZW50IHJlY29uc3RydWN0ZWQgZnJvbSBwdWJsaWMgc2lnbmFscyBpcyB0aGUgb25seQphdXRob3JpemF0aW9uIHN1YmplY3QuIEJvdGggbGltYnMgemVybyBtZWFucyBhIG5vbi1zd2VlcDogYm90aCBzd2VlcCBvdXRwdXQgb3duZXIKY29vcmRpbmF0ZXMgbXVzdCBhbHNvIGJlIHplcm8uIEEgbm9uemVybyBwYWlyIGlzIGEgc3dlZXA6IHRoYXQgYWNjb3VudCBtdXN0CmByZXF1aXJlX2F1dGgoKWAgKGhvc3QgYWNjb3VudCBjcmVkZW50aWFscywgc28gbXVsdGlzaWcgYW5kIHJvdGF0ZWQgc2lnbmVycyB3b3JrOyBhCnJldm9rZWQga2V5IGNhbm5vdCksIG11c3QgYWxyZWFkeSBoYXZlIGEgcHJpdmF0ZSBhZGRyZXNzIGluIHRoZSByZWdpc3RyeSwgYW5kIGJvdGgKc3dlZXAgb3V0cHV0IG93bmVyIGNvb3JkaW5hdGVzIG11c3QgZXF1YWwgdGhhdCByZWdpc3RyeSBrZXkuCgpBc3NldCBpZHM6IFN0ZWxsYXIgKipjb250cmFjdCoqIHRva2VuIGBDLi4uYCBhZGRyZXNzZXMgZW5jb2RlZCBhcyB0d28gZmllbGQgZWxlbWVudHMgKHNhbWUgMzItYnl0ZQpzcGxpdCBhcyBhY2NvdW50IGtleXMg4oCUIHNlZSBgY2lyAAAACHRyYW5zYWN0AAAABgAAAAAAAAAEZnJvbQAAABMAAAAAAAAABW5vbmNlAAAAAAAABgAAAAAAAAALcHJvb2ZfYnl0ZXMAAAAADgAAAAAAAAARcHViX3NpZ25hbHNfYnl0ZXMAAAAAAAAOAAAAAAAAABBjaXBoZXJ0ZXh0X2J5dGVzAAAADgAAAAAAAAARa3l0X2F1dGhvcml6YXRpb24AAAAAAAPoAAAH0AAAABdLeXRQYXNzYWdlQXV0aG9yaXphdGlvbgAAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAE9SZXR1cm5zIHRoZSBhZG1pbiBhY2NvdW50LgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIFNvcm9iYW4gZW52aXJvbm1lbnQuAAAAAAlnZXRfYWRtaW4AAAAAAAAAAAAAAQAAA+gAAAAT",
        "AAAAAAAAAE1CbG9ja3MgYHVzZXJgIGZyb20gcHVibGljIG91dHB1dC4gYG9wZXJhdG9yYCBtdXN0IGhvbGQgdGhlIGBibG9ja191c2VyYCByb2xlLgAAAAAAAApibG9ja191c2VyAAAAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAA==",
        "AAAAAAAAAj5HcmFudHMgYSByb2xlIHRvIGFuIGFjY291bnQuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgYWNjb3VudGAgLSBUaGUgYWNjb3VudCB0byBncmFudCB0aGUgcm9sZSB0by4KKiBgcm9sZWAgLSBUaGUgcm9sZSB0byBncmFudC4KKiBgY2FsbGVyYCAtIFRoZSBhZGRyZXNzIG9mIHRoZSBjYWxsZXIsIG11c3QgYmUgdGhlIGFkbWluIG9yIGhhdmUgdGhlCmBSb2xlQWRtaW5gIGZvciB0aGUgYHJvbGVgLgoKIyBFcnJvcnMKCiogW2BBY2Nlc3NDb250cm9sRXJyb3I6OlVuYXV0aG9yaXplZGBdIC0gSWYgdGhlIGNhbGxlciBkb2VzIG5vdCBoYXZlCmVub3VnaCBwcml2aWxlZ2VzLgoqIFtgQWNjZXNzQ29udHJvbEVycm9yOjpNYXhSb2xlc0V4Y2VlZGVkYF0gLSBJZiBhZGRpbmcgYSBuZXcgcm9sZSB3b3VsZApleGNlZWQgdGhlIG1heGltdW0gYWxsb3dlZCBudW1iZXIgb2Ygcm9sZXMuCgojIEV2ZW50cwoKKiB0b3BpY3MgLSBgWyJyb2xlX2dyYW50ZWQiLCByb2xlOiBTeW1ib2wsIGFjY291bnQ6IEFkZHJlc3NdYAoqIGRhdGEgLSBgW2NhbGxlcjogQWRkcmVzc11gAAAAAAAKZ3JhbnRfcm9sZQAAAAAAAwAAAAAAAAAHYWNjb3VudAAAAAATAAAAAAAAAARyb2xlAAAAEQAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAA==",
        "AAAAAAAAArdSZXZva2VzIGEgcm9sZSBmcm9tIGFuIGFjY291bnQuClRvIHJldm9rZSB0aGUgY2FsbGVyJ3Mgb3duIHJvbGUsIHVzZQpbYEFjY2Vzc0NvbnRyb2w6OnJlbm91bmNlX3JvbGUoKWBdIGluc3RlYWQuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgYWNjb3VudGAgLSBUaGUgYWNjb3VudCB0byByZXZva2UgdGhlIHJvbGUgZnJvbS4KKiBgcm9sZWAgLSBUaGUgcm9sZSB0byByZXZva2UuCiogYGNhbGxlcmAgLSBUaGUgYWRkcmVzcyBvZiB0aGUgY2FsbGVyLCBtdXN0IGJlIHRoZSBhZG1pbiBvciBoYXMgdGhlCmBSb2xlQWRtaW5gIGZvciB0aGUgYHJvbGVgLgoKIyBFcnJvcnMKCiogW2BBY2Nlc3NDb250cm9sRXJyb3I6OlVuYXV0aG9yaXplZGBdIC0gSWYgdGhlIGBjYWxsZXJgIGRvZXMgbm90IGhhdmUKZW5vdWdoIHByaXZpbGVnZXMuCiogW2BBY2Nlc3NDb250cm9sRXJyb3I6OlJvbGVOb3RIZWxkYF0gLSBJZiB0aGUgYGFjY291bnRgIGRvZXNuJ3QgaGF2ZQp0aGUgcm9sZS4KKiBbYEFjY2Vzc0NvbnRyb2xFcnJvcjo6Um9sZUlzRW1wdHlgXSAtIElmIHRoZSByb2xlIGhhcyBubyBtZW1iZXJzLgoKIyBFdmVudHMKCiogdG9waWNzIC0gYFsicm9sZV9yZXZva2VkIiwgcm9sZTogU3ltYm9sLCBhY2NvdW50OiBBZGRyZXNzXWAKKiBkYXRhIC0gYFtjYWxsZXI6IEFkZHJlc3NdYAAAAAALcmV2b2tlX3JvbGUAAAAAAwAAAAAAAAAHYWNjb3VudAAAAAATAAAAAAAAAARyb2xlAAAAEQAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAA==",
        "AAAAAAAAAAAAAAAMZ2V0X3JlZ2lzdHJ5AAAAAAAAAAEAAAPoAAAAEw==",
        "AAAAAAAAAAAAAAAMc2V0X3JlZ2lzdHJ5AAAAAgAAAAAAAAAIcmVnaXN0cnkAAAATAAAAAAAAAAhvcGVyYXRvcgAAABMAAAAA",
        "AAAAAAAAAFBSZW1vdmVzIGB1c2VyYCBmcm9tIHRoZSBibG9ja2xpc3QuIGBvcGVyYXRvcmAgbXVzdCBob2xkIHRoZSBgdW5ibG9ja191c2VyYCByb2xlLgAAAAx1bmJsb2NrX3VzZXIAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAA==",
        "AAAAAAAAAQJgdXBncmFkZXJgIHJlY2VpdmVzIHRoZSBgdXBncmFkZWAgYWN0aW9uIHJvbGUuIFRoZSBhZG1pbiByZWNlaXZlcyBvbmx5CmB1cGdyYWRlX2FkbWluYCBhbmQgdGhlIG90aGVyIGFkbWluIHJvbGVzLgpgcHVibGljX291dHB1dF91bmZyZWV6ZV9sZWRnZXJzYCBpcyBob3cgbWFueSBsZWRnZXJzIGEgcHJpdmF0ZSBhZGRyZXNzIG11c3QKYWdlIGJlZm9yZSBgcHVibGljX291dHB1dGAuIFplcm8gYWxsb3dzIHRoYXQgd2l0aGRyYXdhbCBpbW1lZGlhdGVseS4AAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAABAAAAAAAAAAKdHJlZV9kZXB0aAAAAAAABAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAh1cGdyYWRlcgAAABMAAAAAAAAAHnB1YmxpY19vdXRwdXRfdW5mcmVlemVfbGVkZ2VycwAAAAAABAAAAAA=",
        "AAAAAAAAAbFSZWdpc3RlcnMgYSBuZXcgcGVyLW5vbmNlIFpLIGNpcmN1aXQgY29uZmlndXJhdGlvbiAoVksgKyBmdWxsIGNpcmN1aXQgc2hhcGUpLiBSZXF1aXJlcwp0aGUgYGFkZF96a19jb25maWdgIHJvbGU7IGZhaWxzIGlmIGBub25jZWAgYWxyZWFkeSBoYXMgYSBjb25maWcuIFZhbGlkYXRlcyBgbl9vdXRzYCBpcyBldmVuIChsZWF2ZXMgYXJlIGluc2VydGVkCnBhaXJ3aXNlIHZpYSBgUGFpcndpc2VMZWFuSU1UOjppbnNlcnRfdHdvYCksIGBuX2F1ZGl0X3Nsb3RzID49IG5faW5zICsgbl9vdXRzYCwgdGhhdApgYXVkaXRfb2Zmc2V0YC9gb3V0cHV0X25vdGVfb2Zmc2V0YCBtYXRjaCB0aGUgZm9ybXVsYS1kZXJpdmVkIGxheW91dCwgYW5kIHRoYXQgdGhlIFZLJ3MKYGljYCBsZW5ndGggbWF0Y2hlcyB0aGUgcmVzdWx0aW5nIHRvdGFsIHB1YmxpYy1zaWduYWwgY291bnQuAAAAAAAADWFkZF96a19jb25maWcAAAAAAAAMAAAAAAAAAAVub25jZQAAAAAAAAYAAAAAAAAACHZrX2J5dGVzAAAADgAAAAAAAAAFbl9pbnMAAAAAAAAEAAAAAAAAAAZuX291dHMAAAAAAAQAAAAAAAAAD3B1YmxpY19uX2lucHV0cwAAAAAEAAAAAAAAABBwdWJsaWNfbl9vdXRwdXRzAAAABAAAAAAAAAANbl9hdWRpdF9zbG90cwAAAAAAAAQAAAAAAAAADm5vdGVfYXVkaXRfbGVuAAAAAAAEAAAAAAAAAAxhdWRpdF9vZmZzZXQAAAAEAAAAAAAAAA9ub3RlX291dHB1dF9sZW4AAAAABAAAAAAAAAASb3V0cHV0X25vdGVfb2Zmc2V0AAAAAAAEAAAAAAAAAAhvcGVyYXRvcgAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAFFSZWFkcyBhIHJlZ2lzdGVyZWQgWksgY29uZmlnIChleHRlbmRpbmcgaXRzIHBlcnNpc3RlbnQgVFRMKSwgb3IgYE5vbmVgIGlmIGFic2VudC4AAAAAAAANZ2V0X3prX2NvbmZpZwAAAAAAAAEAAAAAAAAABW5vbmNlAAAAAAAABgAAAAEAAAPoAAAH0AAAAAhaa0NvbmZpZw==",
        "AAAAAAAAAGtSZXR1cm5zIHRydWUgaWYgYHJvb3RgIGFwcGVhcnMgaW4gdGhlIHJlY2VudCByb290IGhpc3RvcnkgKHJpbmcgYnVmZmVyKS4KQWxsLXplcm8gYnl0ZXMgYXJlIG5ldmVyIGFjY2VwdGVkLgAAAAANaXNfa25vd25fcm9vdAAAAAAAAAEAAAAAAAAABHJvb3QAAAPuAAAAIAAAAAEAAAAB",
        "AAAAAAAAAK5Db3BpZXMgdXAgdG8gYG1heF9pdGVtc2AgbGVhdmVzLCB0aGVuIHRoZSBmcm9udGllciwgdGhlbiByb290LWhpc3RvcnkKc2xvdHMuIE1pc3NpbmcgbnVsbC1saWtlIGdhcHMgaW4gdGhlIHJvb3QgcmluZyBhcmUgc2tpcHBlZC4gUmUtY2FsbGluZwpjb250aW51ZXMgZnJvbSB0aGUgc3RvcmVkIGN1cnNvci4AAAAAAA1taWdyYXRlX3JhbmdlAAAAAAAAAQAAAAAAAAAJbWF4X2l0ZW1zAAAAAAAABAAAAAEAAAAE",
        "AAAAAAAAAd5XaXRoZHJhdyBvbmUgbm90ZSB0byBpdHMgcmVnaXN0ZXJlZCBvd25lciB3aXRob3V0IGEgR3JvdGgxNiBwcm9vZi4KYFBvc2VpZG9uMihQTktDLCBuaylgIG11c3QgZXF1YWwgYm90aCBgbm90ZS5ua19jb21taXRgIGFuZCB0aGUgcmVnaXN0cnkgcmVjb3JkIG9mIGB0b2A7CnRoZSBjb25zdW1lZCBOdWxsaWZpZXIgSGFzaCBpcyB0aGUgb25lIGB0cmFuc2FjdGAgd291bGQgcHVibGlzaCBmb3IgdGhlIHNhbWUgbm90ZS4KYHRvYCBtdXN0IGJlIHRoZSByZWdpc3RyeSBvd25lciBvZiBgb3duZXJfcHViYCwgdGhlIHJlZ2lzdHJhdGlvbiBtdXN0IGJlIGF0IGxlYXN0CmBwdWJsaWNfb3V0cHV0X3VuZnJlZXplX2xlZGdlcnNgIG9sZCwgYHRvYCBtdXN0IG5vdCBiZSBibG9ja2VkLCBhbmQgYHRvYCBtdXN0IGF1dGhvcml6ZSB0aGUgY2FsbC4KUmV2ZWFsaW5nIGBua2AgbGlua3MgZXZlcnkgc3BlbmQgdW5kZXIgdGhhdCBwcml2YXRlIGFkZHJlc3MuAAAAAAANcHVibGljX291dHB1dAAAAAAAAAQAAAAAAAAABG5vdGUAAAfQAAAAC05vdGVPcGVuaW5nAAAAAAAAAAAKbGVhZl9pbmRleAAAAAAABAAAAAAAAAACdG8AAAAAABMAAAAAAAAAAm5rAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAAAAAAANcmVub3VuY2Vfcm9sZQAAAAAAAAIAAAAAAAAABHJvbGUAAAARAAAAAAAAAAZjYWxsZXIAAAAAABMAAAAA",
        "AAAAAAAAAMVSZXR1cm5zIHRoZSBhZG1pbiByb2xlIGZvciBhIHNwZWNpZmljIHJvbGUuCklmIG5vIGFkbWluIHJvbGUgaXMgZXhwbGljaXRseSBzZXQsIHJldHVybnMgYE5vbmVgLgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIFNvcm9iYW4gZW52aXJvbm1lbnQuCiogYHJvbGVgIC0gVGhlIHJvbGUgdG8gcXVlcnkgdGhlIGFkbWluIHJvbGUgZm9yLgAAAAAAAA5nZXRfcm9sZV9hZG1pbgAAAAAAAQAAAAAAAAAEcm9sZQAAABEAAAABAAAD6AAAABE=",
        "AAAAAAAAAfZBbGxvd3MgdGhlIGN1cnJlbnQgYWRtaW4gdG8gcmVub3VuY2UgdGhlaXIgcm9sZSwgbWFraW5nIHRoZSBjb250cmFjdApwZXJtYW5lbnRseSBhZG1pbi1sZXNzLiBUaGlzIGlzIHVzZWZ1bCBmb3IgZGVjZW50cmFsaXphdGlvbiBwdXJwb3NlcwpvciB3aGVuIHRoZSBhZG1pbiByb2xlIGlzIG5vIGxvbmdlciBuZWVkZWQuIE9uY2UgdGhlIGFkbWluIGlzCnJlbm91bmNlZCwgaXQgY2Fubm90IGJlIHJlaW5zdGF0ZWQuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4KCiMgRXJyb3JzCgoqIFtgQWNjZXNzQ29udHJvbEVycm9yOjpBZG1pbk5vdFNldGBdIC0gSWYgbm8gYWRtaW4gYWNjb3VudCBpcyBzZXQuCgojIEV2ZW50cwoKKiB0b3BpY3MgLSBgWyJhZG1pbl9yZW5vdW5jZWQiLCBhZG1pbjogQWRkcmVzc11gCiogZGF0YSAtIGBbXWAKCiMgTm90ZXMKCiogQXV0aG9yaXphdGlvbiBmb3IgdGhlIGN1cnJlbnQgYWRtaW4gaXMgcmVxdWlyZWQuAAAAAAAOcmVub3VuY2VfYWRtaW4AAAAAAAAAAAAA",
        "AAAAAAAAAb1TZXRzIGBhZG1pbl9yb2xlYCBhcyB0aGUgYWRtaW4gcm9sZSBvZiBgcm9sZWAuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgcm9sZWAgLSBUaGUgcm9sZSB0byBzZXQgdGhlIGFkbWluIGZvci4KKiBgYWRtaW5fcm9sZWAgLSBUaGUgbmV3IGFkbWluIHJvbGUuCgojIEV2ZW50cwoKKiB0b3BpY3MgLSBgWyJyb2xlX2FkbWluX2NoYW5nZWQiLCByb2xlOiBTeW1ib2xdYAoqIGRhdGEgLSBgW3ByZXZpb3VzX2FkbWluX3JvbGU6IFN5bWJvbCwgbmV3X2FkbWluX3JvbGU6IFN5bWJvbF1gCgojIEVycm9ycwoKKiBbYEFjY2Vzc0NvbnRyb2xFcnJvcjo6QWRtaW5Ob3RTZXRgXSAtIElmIGFkbWluIGFjY291bnQgaXMgbm90IHNldC4KCiMgTm90ZXMKCiogQXV0aG9yaXphdGlvbiBmb3IgdGhlIGN1cnJlbnQgYWRtaW4gaXMgcmVxdWlyZWQuAAAAAAAADnNldF9yb2xlX2FkbWluAAAAAAACAAAAAAAAAARyb2xlAAAAEQAAAAAAAAAKYWRtaW5fcm9sZQAAAAAAEQAAAAA=",
        "AAAAAAAAAERMaWZ0cyB0aGUgcGF1c2Ugd2l0aG91dCBidW1waW5nIHRoZSBzY2hlbWEuIENvcGllZCBrZXlzIHN0YXkgdW5yZWFkLgAAAA9hYm9ydF9taWdyYXRpb24AAAAAAQAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAA==",
        "AAAAAAAAAIhQYXVzZXMgdXNlciBhbmQgYWRtaW4gbXV0YXRpb25zIGFuZCBvcGVucyBhIGJhdGNoZWQgY29weSBpbnRvIHRoZQptaWdyYXRpb24gbmFtZXNwYWNlLiBgdG9fdmVyc2lvbmAgbXVzdCBiZSB0aGUgY3VycmVudCBzY2hlbWEgcGx1cyBvbmUuAAAAD2JlZ2luX21pZ3JhdGlvbgAAAAACAAAAAAAAAAp0b192ZXJzaW9uAAAAAAAEAAAAAAAAAAhvcGVyYXRvcgAAABMAAAAA",
        "AAAAAAAAA2NHZXRzIGFsbCBjb21taXRtZW50cyAobGVhdmVzKSBpbiB0aGUgbWVya2xlIHRyZWUuIFJlYWQtb25seSB2aWV3IGhlbHBlciAobm90IGNhbGxlZCBmcm9tCmB0cmFuc2FjdGAvYGFkZF96a19jb25maWdgIG9yIGFueSBvdGhlciBzdGF0ZS1tdXRhdGluZyBlbnRyeXBvaW50KSBpbnRlbmRlZCBmb3Igb2ZmLWNoYWluCnNpbXVsYXRpb24vcXVlcmllczsgaXRzIGNvc3Qgc2NhbGVzIHdpdGggYGNvdW50YCwgd2hpY2ggZ3Jvd3Mgd2l0aCByZWFsIHBvb2wgdXNhZ2UgcmF0aGVyCnRoYW4gd2l0aCBhIHNpbmdsZSBjYWxsZXItY29udHJvbGxlZCBpbnB1dCwgc28gaXQgZG9lcyBub3QgbGV0IG9uZSB0cmFuc2FjdGlvbiBjb25zdW1lIGEKZGlzcHJvcG9ydGlvbmF0ZSBzaGFyZSBvZiBhIGJsb2NrJ3MgcmVzb3VyY2VzIHRoZSB3YXkgYW4gYWRtaW4vdXNlci1jb250cm9sbGVkIHNoYXBlCnBhcmFtZXRlciB3b3VsZC4gQWNrbm93bGVkZ2VkIGBkb3MtdW5ib3VuZGVkLW9wZXJhdGlvbmAgZmluZGluZy4KCmBsZWF2ZXNgIGlzIGEgbG9jYWwgaW4tbWVtb3J5IGBWZWNgIChgdmVjIVsmZW52XWApLCBub3QgcGVyc2lzdGVudCBjb250cmFjdCBzdG9yYWdlLCBzbwp0aGVyZSBpcyBubyBzdG9yYWdlLXNpZGUgYWNjZXNzLWNvbnRyb2wgY29uY2VybiBpbiB0aGUgYHB1c2hfYmFja2AgYmVsb3cgZWl0aGVyOwphY2tub3dsZWRnZWQgYGRvcy11bmV4cGVjdGVkLXJldmVydC13aXRoLXN0b3JhZ2VgIGZhbHNlIHBvc2l0aXZlLiBCb3RoIGFja25vd2xlZGdtZW50cyBhcmUKZnVuY3Rpb24tbGV2ZWwgYmVjYXVzZSBuZWl0aGVyIGRldGVjdG9yIHJlc3BlY3RzIGEgYCNbYWxsb3ddYCBwbGFjZWQgb24gdGhlIGxvb3Avc3RhdGVtZW50Cml0c2VsZi4AAAAAD2dldF9jb21taXRtZW50cwAAAAAAAAAAAQAAA+oAAAPuAAAAIA==",
        "AAAAAAAAADRHZXRzIHRoZSBjdXJyZW50IG1lcmtsZSByb290IG9mIHRoZSBjb21taXRtZW50IHRyZWUuAAAAD2dldF9tZXJrbGVfcm9vdAAAAAAAAAAAAQAAA+4AAAAg",
        "AAAAAAAAAllSZXR1cm5zIHRoZSBhY2NvdW50IGF0IHRoZSBzcGVjaWZpZWQgaW5kZXggZm9yIGEgZ2l2ZW4gcm9sZS4KCkEgZnVuY3Rpb24gdG8gZ2V0IGFsbCBtZW1iZXJzIG9mIGEgcm9sZSBpcyBub3QgcHJvdmlkZWQgYmVjYXVzZSB0aGF0CndvdWxkIGJlIHVuYm91bmRlZC4gVG8gZW51bWVyYXRlIGFsbCBtZW1iZXJzIG9mIGEgcm9sZSwgdXNlCltgQWNjZXNzQ29udHJvbDo6Z2V0X3JvbGVfbWVtYmVyX2NvdW50KClgXSB0byBnZXQgdGhlIHRvdGFsIG51bWJlciBvZgptZW1iZXJzIGFuZCB0aGVuIHVzZSBbYEFjY2Vzc0NvbnRyb2w6OmdldF9yb2xlX21lbWJlcigpYF0gdG8gcmV0cmlldmUKZWFjaCBtZW1iZXIgb25lIGJ5IG9uZS4KCiMgQXJndW1lbnRzCgoqIGBlYCAtIEFjY2VzcyB0byBTb3JvYmFuIGVudmlyb25tZW50LgoqIGByb2xlYCAtIFRoZSByb2xlIHRvIHF1ZXJ5LgoqIGBpbmRleGAgLSBUaGUgaW5kZXggb2YgdGhlIGFjY291bnQgdG8gcmV0cmlldmUuCgojIEVycm9ycwoKKiBbYEFjY2Vzc0NvbnRyb2xFcnJvcjo6SW5kZXhPdXRPZkJvdW5kc2BdIC0gSWYgdGhlIGluZGV4IGlzIG91dCBvZgpib3VuZHMgZm9yIHRoZSByb2xlJ3MgbWVtYmVyIGxpc3QuAAAAAAAAD2dldF9yb2xlX21lbWJlcgAAAAACAAAAAAAAAARyb2xlAAAAEQAAAAAAAAAFaW5kZXgAAAAAAAAEAAAAAQAAABM=",
        "AAAAAAAAAINQZXJtYW5lbnRseSBkaXNhYmxlcyBXQVNNIHJlcGxhY2VtZW50LiBPcGVyYXRpb25hbCBhZG1pbiBjYWxscyBzdGF5CmF2YWlsYWJsZS4gQ2Fubm90IGJlIHVuZG9uZSwgYW5kIGNhbm5vdCBydW4gZHVyaW5nIGEgbWlncmF0aW9uLgAAAAAQZGlzYWJsZV91cGdyYWRlcwAAAAEAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAA=",
        "AAAAAAAAAAAAAAAQZ2V0X2t5dF9yZWdpc3RyeQAAAAAAAAABAAAD6AAAABM=",
        "AAAAAAAAAClHZXRzIHRoZSBjdXJyZW50IGRlcHRoIG9mIHRoZSBtZXJrbGUgdHJlZQAAAAAAABBnZXRfbWVya2xlX2RlcHRoAAAAAAAAAAEAAAAE",
        "AAAAAAAAAD1SZXR1cm5zIHdoZXRoZXIgYGFjY291bnRgIGlzIG9uIHRoZSBwdWJsaWMtb3V0cHV0IGJsb2NrIGxpc3QuAAAAAAAAEGlzX29uX2Jsb2NrX2xpc3QAAAABAAAAAAAAAAdhY2NvdW50AAAAABMAAAABAAAAAQ==",
        "AAAAAAAAAAAAAAAQc2V0X2t5dF9yZWdpc3RyeQAAAAIAAAAAAAAADGt5dF9yZWdpc3RyeQAAABMAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAA=",
        "AAAAAAAAAAAAAAAQdXBncmFkZXNfZW5hYmxlZAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAEpUb2tlbiBiYWxhbmNlIGhlbGQgYnkgdGhpcyBjb250cmFjdCBmb3IgYSBTdGVsbGFyIGFzc2V0IGNvbnRyYWN0IChgQy4uLmApLgAAAAAAEWdldF90b2tlbl9iYWxhbmNlAAAAAAAAAQAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAADZSZXR1cm5zIHdoZXRoZXIgYGFjY291bnRgIGhvbGRzIHRoZSBgYmxvY2tfdXNlcmAgcm9sZS4AAAAAABFpc19ibG9ja19vcGVyYXRvcgAAAAAAAAEAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAAB",
        "AAAAAAAAAIhCdW1wcyB0aGUgc2NoZW1hIHZlcnNpb24gYW5kIGxpZnRzIHRoZSBwYXVzZSBhZnRlciB0aGUgbGVhZiByZXBsYXkgcm9vdAptYXRjaGVzIHRoZSBzdG9yZWQgTWVya2xlIHJvb3QgYW5kIHRoZSByYW5nZSBjdXJzb3IgaXMgZmluaXNoZWQuAAAAEmZpbmFsaXplX21pZ3JhdGlvbgAAAAAAAQAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAA==",
        "AAAAAAAAARxSZXR1cm5zIGEgdmVjdG9yIGNvbnRhaW5pbmcgYWxsIGV4aXN0aW5nIHJvbGVzLgpEZWZhdWx0cyB0byBlbXB0eSB2ZWN0b3IgaWYgbm8gcm9sZXMgZXhpc3QuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4KCiMgTm90ZXMKClRoaXMgZnVuY3Rpb24gcmV0dXJucyBhbGwgcm9sZXMgdGhhdCBjdXJyZW50bHkgaGF2ZSBhdCBsZWFzdCBvbmUgbWVtYmVyLgpUaGUgbWF4aW11bSBudW1iZXIgb2Ygcm9sZXMgaXMgbGltaXRlZCBieSBbYE1BWF9ST0xFU2BdLgAAABJnZXRfZXhpc3Rpbmdfcm9sZXMAAAAAAAAAAAABAAAD6gAAABE=",
        "AAAAAAAAADJFcGhlbWVyYWwga2V5ICh4LCB5KSBmb3IgYSBsZWFmIGluZGV4LCBpZiBwcmVzZW50LgAAAAAAEmdldF9sZWFmX2VwaGVtZXJhbAAAAAAAAQAAAAAAAAAKbGVhZl9pbmRleAAAAAAABAAAAAEAAAPoAAAH0AAAABJFcGhlbWVyYWxLZXlDb29yZHMAAA==",
        "AAAAAAAAAAAAAAASZ2V0X21pZ3JhdGVkX2NvdW50AAAAAAAAAAAAAQAAAAY=",
        "AAAAAAAAAAAAAAASZ2V0X3NjaGVtYV92ZXJzaW9uAAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAINDb3BpZXMgbnVsbGlmaWVyIGZsYWdzIGZvciB0aGUgc3VwcGxpZWQgaGFzaGVzLiBVbmtub3duIGhhc2hlcyBhbmQKcmVwZWF0cyBhcmUgbm8tb3BzLiBUaGUgY2FsbGVyIGRvZXMgbm90IHN1cHBseSB0aGUgc3RvcmVkIHZhbHVlLgAAAAASbWlncmF0ZV9udWxsaWZpZXJzAAAAAAABAAAAAAAAAApudWxsaWZpZXJzAAAAAAPqAAAD7gAAACAAAAABAAAABA==",
        "AAAAAAAAALJNYXJrcyBhIHJlZ2lzdGVyZWQgWksgY29uZmlnIGFzIGRlcHJlY2F0ZWQ7IHN1YnNlcXVlbnQgYHRyYW5zYWN0YCBjYWxscyByZWZlcmVuY2luZyB0aGlzCmBub25jZWAgZmFpbCB3aXRoIFtgRXJyb3I6OlprQ29uZmlnRGVwcmVjYXRlZGBdLiBSZXF1aXJlcyB0aGUgYGRlcHJlY2F0ZV96a19jb25maWdgIHJvbGUuAAAAAAATZGVwcmVjYXRlX3prX2NvbmZpZwAAAAACAAAAAAAAAAVub25jZQAAAAAAAAYAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAAAAAAATZ2V0X291dHB1dF91bmZyZWV6ZQAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAADhSZXR1cm5zIHdoZXRoZXIgYGFjY291bnRgIGhvbGRzIHRoZSBgdW5ibG9ja191c2VyYCByb2xlLgAAABNpc191bmJsb2NrX29wZXJhdG9yAAAAAAEAAAAAAAAAB2FjY291bnQAAAAAEwAAAAEAAAAB",
        "AAAAAAAAAO5SZXBsYWNlcyB0aGUgcHVibGljLW91dHB1dCB1bmZyZWV6ZSBsZW5ndGguIGBvcGVyYXRvcmAgbXVzdCBob2xkCmBzZXRfcHVibGljX291dHB1dF91bmZyZWV6ZWAuIFplcm8gYWxsb3dzIGBwdWJsaWNfb3V0cHV0YCBpbW1lZGlhdGVseS4KVGhlIGVudHJ5cG9pbnQgbmFtZSBpcyBzaG9ydGVyIHRoYW4gdGhlIHJvbGU6IFNvcm9iYW4gbGltaXRzIGV4cG9ydGVkCmZ1bmN0aW9uIG5hbWVzIHRvIDMyIGNoYXJhY3RlcnMuAAAAAAATc2V0X291dHB1dF91bmZyZWV6ZQAAAAACAAAAAAAAAAdsZWRnZXJzAAAAAAQAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAA=",
        "AAAAAAAABABJbml0aWF0ZXMgdGhlIGFkbWluIHJvbGUgdHJhbnNmZXIuCkFkbWluIHByaXZpbGVnZXMgZm9yIHRoZSBjdXJyZW50IGFkbWluIGFyZSBub3QgcmV2b2tlZCB1bnRpbCB0aGUKcmVjaXBpZW50IGFjY2VwdHMgdGhlIHRyYW5zZmVyLgpPdmVycmlkZXMgdGhlIHByZXZpb3VzIHBlbmRpbmcgdHJhbnNmZXIgaWYgdGhlcmUgaXMgb25lLgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIFNvcm9iYW4gZW52aXJvbm1lbnQuCiogYG5ld19hZG1pbmAgLSBUaGUgYWNjb3VudCB0byB0cmFuc2ZlciB0aGUgYWRtaW4gcHJpdmlsZWdlcyB0by4KKiBgbGl2ZV91bnRpbF9sZWRnZXJgIC0gVGhlIGxlZGdlciBudW1iZXIgYXQgd2hpY2ggdGhlIHBlbmRpbmcgdHJhbnNmZXIKZXhwaXJlcy4gSWYgYGxpdmVfdW50aWxfbGVkZ2VyYCBpcyBgMGAsIHRoZSBwZW5kaW5nIHRyYW5zZmVyIGlzCmNhbmNlbGxlZC4gYGxpdmVfdW50aWxfbGVkZ2VyYCBhcmd1bWVudCBpcyBpbXBsaWNpdGx5IGJvdW5kZWQgYnkgdGhlCm1heGltdW0gYWxsb3dlZCBUVEwgZXh0ZW5zaW9uIGZvciBhIHRlbXBvcmFyeSBzdG9yYWdlIGVudHJ5IGFuZApzcGVjaWZ5aW5nIGEgaGlnaGVyIHZhbHVlIHdpbGwgY2F1c2UgdGhlIGNvZGUgdG8gcGFuaWMuCgojIEVycm9ycwoKKiBbYGNyYXRlOjpyb2xlX3RyYW5zZmVyOjpSb2xlVHJhbnNmZXJFcnJvcjo6Tm9QZW5kaW5nVHJhbnNmZXJgXSAtIElmCnRyeWluZyB0byBjYW5jZWwgYSB0cmFuc2ZlciB0aGF0IGRvZXNuJ3QgZXhpc3QuCiogW2BjcmF0ZTo6cm9sZV90cmFuc2Zlcjo6Um9sZVRyYW5zZmVyRXJyb3I6OkludmFsaWRMaXZlVW50aWxMZWRnZXJgXSAtCklmIHRoZSBzcGVjaWZpZWQgbGVkZ2VyIGlzIGluIHRoZSBwYXN0LgoqIFtgY3JhdGU6OnJvbGVfdHJhbnNmZXI6OlJvbGVUcmFuc2ZlckVycm9yOjpJbnZhbGlkUGVuZGluZ0FjY291bnRgXSAtCklmIHRoZSBzcGVjaWZpZWQgcGVuZGluZyBhY2NvdW50IGlzIG5vdCB0aGUgc2FtZSBhcyB0aGUgcHJvdmlkZWQgYG5ld2AKYWRkcmVzcy4KAAAAE3RyYW5zZmVyX2FkbWluX3JvbGUAAAAAAgAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAAAAAARbGl2ZV91bnRpbF9sZWRnZXIAAAAAAAAEAAAAAA==",
        "AAAAAAAAADpHZXRzIHRoZSBudW1iZXIgb2YgY29tbWl0bWVudHMgKGxlYXZlcykgaW4gdGhlIG1lcmtsZSB0cmVlAAAAAAAUZ2V0X2NvbW1pdG1lbnRfY291bnQAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAYVDb21wbGV0ZXMgdGhlIDItc3RlcCBhZG1pbiB0cmFuc2Zlci4KCiMgQXJndW1lbnRzCgoqIGBlYCAtIEFjY2VzcyB0byBTb3JvYmFuIGVudmlyb25tZW50LgoKIyBFdmVudHMKCiogdG9waWNzIC0gYFsiYWRtaW5fdHJhbnNmZXJfY29tcGxldGVkIiwgbmV3X2FkbWluOiBBZGRyZXNzXWAKKiBkYXRhIC0gYFtwcmV2aW91c19hZG1pbjogQWRkcmVzc11gCgojIEVycm9ycwoKKiBbYGNyYXRlOjpyb2xlX3RyYW5zZmVyOjpSb2xlVHJhbnNmZXJFcnJvcjo6Tm9QZW5kaW5nVHJhbnNmZXJgXSAtIElmCnRoZXJlIGlzIG5vIHBlbmRpbmcgdHJhbnNmZXIgdG8gYWNjZXB0LgoqIFtgQWNjZXNzQ29udHJvbEVycm9yOjpBZG1pbk5vdFNldGBdIC0gSWYgYWRtaW4gYWNjb3VudCBpcyBub3Qgc2V0LgAAAAAAABVhY2NlcHRfYWRtaW5fdHJhbnNmZXIAAAAAAAAAAAAAAA==",
        "AAAAAAAAAFRGaWxsZWQtc3VidHJlZSBmcm9udGllciBhZnRlciB0aGUgbGFzdCBwYWlyd2lzZSBpbnNlcnQgKHJlbG9hZCBvbiB0aGUgbmV4dCBkZXBvc2l0KS4AAAAVZ2V0X3BhaXJ3aXNlX2Zyb250aWVyAAAAAAAAAAAAAAEAAAPqAAAD7gAAACA=",
        "AAAAAAAAAMhSZXR1cm5zIHRoZSB0b3RhbCBudW1iZXIgb2YgYWNjb3VudHMgdGhhdCBoYXZlIHRoZSBzcGVjaWZpZWQgcm9sZS4KSWYgdGhlIHJvbGUgZG9lcyBub3QgZXhpc3QsIHJldHVybnMgMC4KCiMgQXJndW1lbnRzCgoqIGBlYCAtIEFjY2VzcyB0byBTb3JvYmFuIGVudmlyb25tZW50LgoqIGByb2xlYCAtIFRoZSByb2xlIHRvIGdldCB0aGUgY291bnQgZm9yLgAAABVnZXRfcm9sZV9tZW1iZXJfY291bnQAAAAAAAABAAAAAAAAAARyb2xlAAAAEQAAAAEAAAAE",
        "AAAAAAAAAMlgcHVibGljTklucHV0c2AgLyBgcHVibGljTk91dHB1dHNgIGZvciB0aGUgbm9uY2UtYDBgICgic3RhbmRhcmQiKSBaSyBjb25maWcuClBhbmljcyB3aXRoIFtgRXJyb3I6OlprQ29uZmlnTm90Rm91bmRgXSB3aGVuIG5vbmNlIGAwYCBpcyB1bnJlZ2lzdGVyZWQuIFByZWZlcgpbYFNlbGY6OmdldF96a19jb25maWdgXSBmb3IgYSBzcGVjaWZpYyBub25jZS4AAAAAAAAWZ2V0X3B1YmxpY19zbG90X2NvbmZpZwAAAAAAAAAAAAEAAAPtAAAAAgAAAAQAAAAE",
        "AAAAAAAAAFpSZXR1cm5zIHRydWUgaWYgdGhlIGdpdmVuIG51bGxpZmllciBoYXNoIGhhcyBhbHJlYWR5IGJlZW4gY29uc3VtZWQgKHVzZWQgaW4gYSB3aXRoZHJhd2FsKS4AAAAAABlpc19udWxpZmllcl9oYXNoX2NvbnN1bWVkAAAAAAAAAQAAAAAAAAAEaGFzaAAAA+4AAAAgAAAAAQAAAAE=",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAHAAAAAAAAAANTnVsbGlmaWVyVXNlZAAAAAAAJxEAAAAAAAAAE0luc3VmZmljaWVudEJhbGFuY2UAAAAnEgAAAAAAAAAXUHJvb2ZWZXJpZmljYXRpb25GYWlsZWQAAAAnEwAAAEtSZXNlcnZlZDogYWRtaW4gY2hlY2tzIHVzZSBPcGVuWmVwcGVsaW4gYEFjY2Vzc0NvbnRyb2xFcnJvcmAuIERvIG5vdCByZXVzZS4AAAAACU9ubHlBZG1pbgAAAAAAJxQAAAAAAAAADlRyZWVBdENhcGFjaXR5AAAAACcVAAAAAAAAABdBc3NvY2lhdGlvblJvb3RNaXNtYXRjaAAAACcWAAAAAAAAABRJbnZhbGlkUHVibGljU2lnbmFscwAAJxcAAAAAAAAAEkludmFsaWRUb2tlbkFtb3VudAAAAAAnGAAAADxQcm9vZiBgc3RhdGVfcm9vdGAgaXMgbm90IGluIHRoZSByZWNlbnQgcm9vdCBoaXN0b3J5IHdpbmRvdy4AAAALVW5rbm93blJvb3QAAAAnGQAAAF5FeGFjdGx5IG9uZSBvdXRwdXQgY29tbWl0bWVudCBpcyBub24temVybzsgb25seSB6ZXJvL3plcm8gb3IgdHdvIG5vbi16ZXJvIG91dHB1dHMgYXJlIGFsbG93ZWQuAAAAAAAVSW52YWxpZENvbW1pdG1lbnRQYWlyAAAAAAAnGgAAAF1TdG9yZWQgTWVya2xlIGZyb250aWVyIGxlbmd0aCBkb2VzIG5vdCBtYXRjaCB0cmVlIGRlcHRoIChjb3JydXB0IG9yIG91dGRhdGVkIHN0b3JhZ2UgbGF5b3V0KS4AAAAAAAAVSW52YWxpZE1lcmtsZUZyb250aWVyAAAAAAAnGwAAAElLWVQgcGFzc2FnZSByZWdpc3RyeSBpcyBub3QgY29uZmlndXJlZCAocmVxdWlyZWQgZm9yIHRoZSBjdXJyZW50IGxheW91dCkuAAAAAAAAEkt5dFJlZ2lzdHJ5TWlzc2luZwAAAAAnHAAAAE5SZXNlcnZlZCAoSDEpOiBvbi1jaGFpbiBhcHBsaWNhdGlvbiBhdWRpdC1rZXkgYWxsb3dsaXN0IHJlbW92ZWQuIERvIG5vdCByZXVzZS4AAAAAABVVbmtub3duQXVkaXRQdWJsaWNLZXkAAAAAACcdAAAATlJlc2VydmVkIChIMSk6IG9uLWNoYWluIGFwcGxpY2F0aW9uIGF1ZGl0LWtleSBhbGxvd2xpc3QgcmVtb3ZlZC4gRG8gbm90IHJldXNlLgAAAAAAFUludmFsaWRBdWRpdFB1YmxpY0tleQAAAAAAJx4AAAA0Tm8gYFprQ29uZmlnYCBpcyByZWdpc3RlcmVkIGZvciB0aGUgcmVxdWVzdGVkIG5vbmNlLgAAABBaa0NvbmZpZ05vdEZvdW5kAAAnHwAAAEhUaGUgYFprQ29uZmlnYCBmb3IgdGhlIHJlcXVlc3RlZCBub25jZSBoYXMgYmVlbiBkZXByZWNhdGVkIGJ5IHRoZSBhZG1pbi4AAAASWmtDb25maWdEZXByZWNhdGVkAAAAACcgAAAAT2BhZGRfemtfY29uZmlnYCB3YXMgY2FsbGVkIHdpdGggYSBgbm9uY2VgIHRoYXQgYWxyZWFkeSBoYXMgYSBjb25maWcgcmVnaXN0ZXJlZC4AAAAAFVprQ29uZmlnQWxyZWFkeUV4aXN0cwAAAAAAJyEAAADnYGFkZF96a19jb25maWdgIHNoYXBlIHBhcmFtZXRlcnMgYXJlIGluY29uc2lzdGVudCAob2RkIGBuX291dHNgLCBpbnN1ZmZpY2llbnQKYG5fYXVkaXRfc2xvdHNgLCBhbiBgYXVkaXRfb2Zmc2V0YC9gb3V0cHV0X25vdGVfb2Zmc2V0YCB0aGF0IGRvZXNuJ3QgbWF0Y2ggdGhlCmZvcm11bGEtZGVyaXZlZCB2YWx1ZSwgb3IgYSBWSyB3aG9zZSBgaWNgIGxlbmd0aCBkb2Vzbid0IG1hdGNoIHRoZSBzaGFwZSkuAAAAAA9JbnZhbGlkWmtDb25maWcAAAAnIgAAAD5gX19jb25zdHJ1Y3RvcmAgd2FzIGNhbGxlZCB3aXRoIGB0cmVlX2RlcHRoID4gTUFYX1RSRUVfREVQVEhgLgAAAAAAEEludmFsaWRUcmVlRGVwdGgAACcjAAAAU0R1cGxpY2F0ZSBudWxsaWZpZXIgaGFzaGVzIGFwcGVhciBpbiBhIHNpbmdsZSBgdHJhbnNhY3RgIHB1YmxpYy1zaWduYWwgdmVjdG9yIChDMykuAAAAABJEdXBsaWNhdGVOdWxsaWZpZXIAAAAAJyQAAABIQ2FsbGRhdGEgZXNjcm93IHJlY2lwaWVudCBkb2VzIG5vdCBtYXRjaCB0aGUgcHVibGljLXNpZ25hbCBlc2Nyb3cgbGltYnMuAAAAF0VzY3Jvd1JlY2lwaWVudE1pc21hdGNoAAAAJyUAAABXQSBzd2VlcCAobm9uLXplcm8gcHVibGljIGVzY3JvdyByZWNpcGllbnQpIHJlcXVpcmVzIGEgcmVnaXN0cnkgcmVjb3JkIGZvciB0aGF0IGFjY291bnQuAAAAACBTd2VlcFJlcXVpcmVzUmVnaXN0ZXJlZFJlY2lwaWVudAAAJyYAAAA1UmVjb21wdXRlZCBjb21taXRtZW50IGRvZXMgbm90IG1hdGNoIHRoZSBzdG9yZWQgbGVhZi4AAAAAAAANTm90ZU5vdEluVHJlZQAAAAAAJycAAAAyUmVnaXN0cnkgb3duZXIgb2YgdGhlIG5vdGUgcHVibGljIGtleSBpcyBub3QgYHRvYC4AAAAAABlQdWJsaWNPdXRwdXRPd25lck1pc21hdGNoAAAAAAAnKAAAAD5QdWJsaWMgb3V0cHV0IG9wZW5pbmcgaXMgbm90IGEgcG9zaXRpdmUgcmVnaXN0ZXJlZC1vd25lciBub3RlLgAAAAAAE0ludmFsaWRQdWJsaWNPdXRwdXQAAAAnKQAAAChEZXN0aW5hdGlvbiBhZGRyZXNzIGlzIG9uIHRoZSBibG9ja2xpc3QuAAAAC1VzZXJCbG9ja2VkAAAAJyoAAABPVGhlIHJlZ2lzdHJ5IHJlY29yZCBpcyBuZXdlciB0aGFuIHRoZSBjb25maWd1cmVkIHB1YmxpYy1vdXRwdXQgdW5mcmVlemUgcGVyaW9kLgAAAAAVUHVibGljT3V0cHV0S2V5RnJvemVuAAAAAAAnKwAAAFZgUG9zZWlkb24yKFBOS0MsIG5rKWAsIHRoZSBub3RlJ3MgTnVsbGlmaWVyIEtleSBDb21taXRtZW50LCBhbmQgdGhlIHJlZ2lzdHJ5J3MgZGlmZmVyLgAAAAAAFE51bGxpZmllcktleU1pc21hdGNoAAAnLA==",
        "AAAAAQAAAERFcGhlbWVyYWwgQmFieUp1Ykp1YiAvIEVDREggcG9pbnQgKG5vdCBoYXNoZWQgaW50byB0aGUgTWVya2xlIHRyZWUpLgAAAAAAAAASRXBoZW1lcmFsS2V5Q29vcmRzAAAAAAACAAAAAAAAAAF4AAAAAAAD7gAAACAAAAAAAAAAAXkAAAAAAAPuAAAAIA==",
        "AAAABQAAAD1FbWl0dGVkIGJ5IFtgY3JhdGU6OlByaXZhY3lQb29sc0NvbnRyYWN0OjpzZXRfa3l0X3JlZ2lzdHJ5YF0uAAAAAAAAAAAAAA5LeXRSZWdpc3RyeVNldAAAAAAAAgAAAAVhZG1pbgAAAAAAABBreXRfcmVnaXN0cnlfc2V0AAAAAQAAAAAAAAAIcmVnaXN0cnkAAAATAAAAAAAAAAA=",
        "AAAABQAAADlFbWl0dGVkIGJ5IFtgY3JhdGU6OlByaXZhY3lQb29sc0NvbnRyYWN0OjpzZXRfcmVnaXN0cnlgXS4AAAAAAAAAAAAAC1JlZ2lzdHJ5U2V0AAAAAAIAAAAFYWRtaW4AAAAAAAAMcmVnaXN0cnlfc2V0AAAAAQAAAAAAAAAIcmVnaXN0cnkAAAATAAAAAAAAAAA=",
        "AAAAAQAAAQJBZG1pbi1tYW5hZ2VkLCBub25jZS1rZXllZCBaSyBjaXJjdWl0IGNvbmZpZ3VyYXRpb246IHZlcmlmaWNhdGlvbiBrZXkgcGx1cyBldmVyeSBkeW5hbWljCnNoYXBlIHBhcmFtZXRlciBvZiB0aGUgYFRyYW5zYWN0aW9uKC4uLilgIGNpcmN1aXQgaW5zdGFudGlhdGlvbiB1c2VkIHRvIHZlcmlmeSBhIGB0cmFuc2FjdGAKY2FsbCBmb3IgdGhhdCBub25jZSAoc2VlIGBjaXJjdWl0cy9tYWluLmNpcmNvbWAgLyBgbGlicy96azo6WmtMYXlvdXRQYXJhbXNgKS4AAAAAAAAAAAAIWmtDb25maWcAAAALAAAAAAAAAAxhdWRpdF9vZmZzZXQAAAAEAAAAAAAAAApkZXByZWNhdGVkAAAAAAABAAAAAAAAAA1uX2F1ZGl0X3Nsb3RzAAAAAAAABAAAAAAAAAAFbl9pbnMAAAAAAAAEAAAAAAAAAAZuX291dHMAAAAAAAQAAAAAAAAADm5vdGVfYXVkaXRfbGVuAAAAAAAEAAAAAAAAAA9ub3RlX291dHB1dF9sZW4AAAAABAAAAAAAAAASb3V0cHV0X25vdGVfb2Zmc2V0AAAAAAAEAAAAAAAAAA9wdWJsaWNfbl9pbnB1dHMAAAAABAAAAAAAAAAQcHVibGljX25fb3V0cHV0cwAAAAQAAAAAAAAACHZrX2J5dGVzAAAADg==",
        "AAAABQAAADpFbWl0dGVkIGJ5IFtgY3JhdGU6OlByaXZhY3lQb29sc0NvbnRyYWN0OjphZGRfemtfY29uZmlnYF0uAAAAAAAAAAAADVprQ29uZmlnQWRkZWQAAAAAAAACAAAABWFkbWluAAAAAAAAD3prX2NvbmZpZ19hZGRlZAAAAAABAAAAAAAAAAVub25jZQAAAAAAAAYAAAABAAAAAA==",
        "AAAABQAAAEBFbWl0dGVkIGJ5IFtgY3JhdGU6OlByaXZhY3lQb29sc0NvbnRyYWN0OjpkZXByZWNhdGVfemtfY29uZmlnYF0uAAAAAAAAABJaa0NvbmZpZ0RlcHJlY2F0ZWQAAAAAAAIAAAAFYWRtaW4AAAAAAAAUemtfY29uZmlnX2RlcHJlY2F0ZWQAAAABAAAAAAAAAAVub25jZQAAAAAAAAYAAAABAAAAAA==",
        "AAAAAQAAAFZQbGFpbnRleHQgb3BlbmluZyBvZiBvbmUgcG9vbCBub3RlLiBGaWVsZCBlbGVtZW50cyBhcmUgMzItYnl0ZSBiaWctZW5kaWFuIGBGcmAgdmFsdWVzLgAAAAAAAAAAAAtOb3RlT3BlbmluZwAAAAAKAAAAAAAAAA5hcHBsaWNhdGlvbl9pZAAAAAAD7gAAACAAAAAAAAAACGFzc2V0X2hpAAAD7gAAACAAAAAAAAAACGFzc2V0X2xvAAAD7gAAACAAAAAAAAAACW5rX2NvbW1pdAAAAAAAA+4AAAAgAAAAAAAAAAludWxsaWZpZXIAAAAAAAPuAAAAIAAAAAAAAAAKb3duZXJfbW9kZQAAAAAD7gAAACAAAAAAAAAAC293bmVyX3B1Yl94AAAAA+4AAAAgAAAAAAAAAAtvd25lcl9wdWJfeQAAAAPuAAAAIAAAAAAAAAAGc2VjcmV0AAAAAAPuAAAAIAAAAAAAAAAFdmFsdWUAAAAAAAPuAAAAIA==",
        "AAAAAQAAAAAAAAAAAAAAF0t5dFBhc3NhZ2VBdXRob3JpemF0aW9uAAAAAAIAAAAAAAAAEWV4cGlyYXRpb25fbGVkZ2VyAAAAAAAABAAAAAAAAAAJc2lnbmF0dXJlAAAAAAAD7gAAAEA=",
        "AAAABAAAAAAAAAAAAAAADFVwZ3JhZGVFcnJvcgAAAAcAAAAAAAAAEFVwZ3JhZGVzRGlzYWJsZWQAADaxAAAAAAAAABNNaWdyYXRpb25JblByb2dyZXNzAAAANrIAAAAAAAAAEk1pZ3JhdGlvbk5vdEFjdGl2ZQAAAAA2swAAAAAAAAATTWlncmF0aW9uSW5jb21wbGV0ZQAAADa0AAAAAAAAABVNaWdyYXRpb25Sb290TWlzbWF0Y2gAAAAAADa1AAAAAAAAABdJbnZhbGlkTWlncmF0aW9uVmVyc2lvbgAAADa2AAAAAAAAABdSZW5vdW5jZUR1cmluZ01pZ3JhdGlvbgAAADa3",
        "AAAABAAAAAAAAAAAAAAAEVJvbGVUcmFuc2ZlckVycm9yAAAAAAAABAAAAAAAAAARTm9QZW5kaW5nVHJhbnNmZXIAAAAAAAiYAAAAAAAAABZJbnZhbGlkTGl2ZVVudGlsTGVkZ2VyAAAAAAiZAAAAAAAAABVJbnZhbGlkUGVuZGluZ0FjY291bnQAAAAAAAiaAAAAAAAAAA9UcmFuc2ZlckV4cGlyZWQAAAAImw==",
        "AAAABQAAACVFdmVudCBlbWl0dGVkIHdoZW4gYSByb2xlIGlzIGdyYW50ZWQuAAAAAAAAAAAAAAtSb2xlR3JhbnRlZAAAAAABAAAADHJvbGVfZ3JhbnRlZAAAAAMAAAAAAAAABHJvbGUAAAARAAAAAQAAAAAAAAAHYWNjb3VudAAAAAATAAAAAQAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAAAAAAI=",
        "AAAABQAAACVFdmVudCBlbWl0dGVkIHdoZW4gYSByb2xlIGlzIHJldm9rZWQuAAAAAAAAAAAAAAtSb2xlUmV2b2tlZAAAAAABAAAADHJvbGVfcmV2b2tlZAAAAAMAAAAAAAAABHJvbGUAAAARAAAAAQAAAAAAAAAHYWNjb3VudAAAAAATAAAAAQAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAAAAAAI=",
        "AAAABQAAAC9FdmVudCBlbWl0dGVkIHdoZW4gdGhlIGFkbWluIHJvbGUgaXMgcmVub3VuY2VkLgAAAAAAAAAADkFkbWluUmVub3VuY2VkAAAAAAABAAAAD2FkbWluX3Jlbm91bmNlZAAAAAABAAAAAAAAAAVhZG1pbgAAAAAAABMAAAABAAAAAg==",
        "AAAABQAAACtFdmVudCBlbWl0dGVkIHdoZW4gYSByb2xlIGFkbWluIGlzIGNoYW5nZWQuAAAAAAAAAAAQUm9sZUFkbWluQ2hhbmdlZAAAAAEAAAAScm9sZV9hZG1pbl9jaGFuZ2VkAAAAAAADAAAAAAAAAARyb2xlAAAAEQAAAAEAAAAAAAAAE3ByZXZpb3VzX2FkbWluX3JvbGUAAAAAEQAAAAAAAAAAAAAADm5ld19hZG1pbl9yb2xlAAAAAAARAAAAAAAAAAI=",
        "AAAABAAAAAAAAAAAAAAAEkFjY2Vzc0NvbnRyb2xFcnJvcgAAAAAACwAAAAAAAAAMVW5hdXRob3JpemVkAAAH0AAAAAAAAAALQWRtaW5Ob3RTZXQAAAAH0QAAAAAAAAAQSW5kZXhPdXRPZkJvdW5kcwAAB9IAAAAAAAAAEUFkbWluUm9sZU5vdEZvdW5kAAAAAAAH0wAAAAAAAAASUm9sZUNvdW50SXNOb3RaZXJvAAAAAAfUAAAAAAAAAAxSb2xlTm90Rm91bmQAAAfVAAAAAAAAAA9BZG1pbkFscmVhZHlTZXQAAAAH1gAAAAAAAAALUm9sZU5vdEhlbGQAAAAH1wAAAAAAAAALUm9sZUlzRW1wdHkAAAAH2AAAAAAAAAASVHJhbnNmZXJJblByb2dyZXNzAAAAAAfZAAAAAAAAABBNYXhSb2xlc0V4Y2VlZGVkAAAH2g==",
        "AAAABQAAADJFdmVudCBlbWl0dGVkIHdoZW4gYW4gYWRtaW4gdHJhbnNmZXIgaXMgY29tcGxldGVkLgAAAAAAAAAAABZBZG1pblRyYW5zZmVyQ29tcGxldGVkAAAAAAABAAAAGGFkbWluX3RyYW5zZmVyX2NvbXBsZXRlZAAAAAIAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAABAAAAAAAAAA5wcmV2aW91c19hZG1pbgAAAAAAEwAAAAAAAAAC",
        "AAAABQAAADJFdmVudCBlbWl0dGVkIHdoZW4gYW4gYWRtaW4gdHJhbnNmZXIgaXMgaW5pdGlhdGVkLgAAAAAAAAAAABZBZG1pblRyYW5zZmVySW5pdGlhdGVkAAAAAAABAAAAGGFkbWluX3RyYW5zZmVyX2luaXRpYXRlZAAAAAMAAAAAAAAADWN1cnJlbnRfYWRtaW4AAAAAAAATAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAAAAAAAAAAAEWxpdmVfdW50aWxfbGVkZ2VyAAAAAAAABAAAAAAAAAAC",
        "AAAABQAAAD5FdmVudCBlbWl0dGVkIHdoZW4gYSB1c2VyIGlzIGJsb2NrZWQgZnJvbSB0cmFuc2ZlcnJpbmcgdG9rZW5zLgAAAAAAAAAAAAtVc2VyQmxvY2tlZAAAAAABAAAADHVzZXJfYmxvY2tlZAAAAAEAAAAAAAAABHVzZXIAAAATAAAAAQAAAAI=",
        "AAAABQAAAEZFdmVudCBlbWl0dGVkIHdoZW4gYSB1c2VyIGlzIHVuYmxvY2tlZCBhbmQgYWxsb3dlZCB0byB0cmFuc2ZlciB0b2tlbnMuAAAAAAAAAAAADVVzZXJVbmJsb2NrZWQAAAAAAAABAAAADnVzZXJfdW5ibG9ja2VkAAAAAAABAAAAAAAAAAR1c2VyAAAAEwAAAAEAAAAC" ]),
      options
    )
  }
  public readonly fromJSON = {
    blocked: this.txFromJSON<boolean>,
        upgrade: this.txFromJSON<null>,
        has_role: this.txFromJSON<Option<u32>>,
        transact: this.txFromJSON<Result<void>>,
        get_admin: this.txFromJSON<Option<string>>,
        block_user: this.txFromJSON<null>,
        grant_role: this.txFromJSON<null>,
        revoke_role: this.txFromJSON<null>,
        get_registry: this.txFromJSON<Option<string>>,
        set_registry: this.txFromJSON<null>,
        unblock_user: this.txFromJSON<null>,
        add_zk_config: this.txFromJSON<Result<void>>,
        get_zk_config: this.txFromJSON<Option<ZkConfig>>,
        is_known_root: this.txFromJSON<boolean>,
        migrate_range: this.txFromJSON<u32>,
        public_output: this.txFromJSON<Result<void>>,
        renounce_role: this.txFromJSON<null>,
        get_role_admin: this.txFromJSON<Option<string>>,
        renounce_admin: this.txFromJSON<null>,
        set_role_admin: this.txFromJSON<null>,
        abort_migration: this.txFromJSON<null>,
        begin_migration: this.txFromJSON<null>,
        get_commitments: this.txFromJSON<Array<Buffer>>,
        get_merkle_root: this.txFromJSON<Buffer>,
        get_role_member: this.txFromJSON<string>,
        disable_upgrades: this.txFromJSON<null>,
        get_kyt_registry: this.txFromJSON<Option<string>>,
        get_merkle_depth: this.txFromJSON<u32>,
        is_on_block_list: this.txFromJSON<boolean>,
        set_kyt_registry: this.txFromJSON<null>,
        upgrades_enabled: this.txFromJSON<boolean>,
        get_token_balance: this.txFromJSON<i128>,
        is_block_operator: this.txFromJSON<boolean>,
        finalize_migration: this.txFromJSON<null>,
        get_existing_roles: this.txFromJSON<Array<string>>,
        get_leaf_ephemeral: this.txFromJSON<Option<EphemeralKeyCoords>>,
        get_migrated_count: this.txFromJSON<u64>,
        get_schema_version: this.txFromJSON<u32>,
        migrate_nullifiers: this.txFromJSON<u32>,
        deprecate_zk_config: this.txFromJSON<Result<void>>,
        get_output_unfreeze: this.txFromJSON<u32>,
        is_unblock_operator: this.txFromJSON<boolean>,
        set_output_unfreeze: this.txFromJSON<null>,
        transfer_admin_role: this.txFromJSON<null>,
        get_commitment_count: this.txFromJSON<u32>,
        accept_admin_transfer: this.txFromJSON<null>,
        get_pairwise_frontier: this.txFromJSON<Array<Buffer>>,
        get_role_member_count: this.txFromJSON<u32>,
        get_public_slot_config: this.txFromJSON<readonly [u32, u32]>,
        is_nulifier_hash_consumed: this.txFromJSON<boolean>
  }
}