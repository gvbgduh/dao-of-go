export const SQLITE_SCHEMA_VERSION = 2;

export const SQLITE_CONNECTION_PRAGMAS = `
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  PRAGMA foreign_keys = ON;
`;

export const SQLITE_V2_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS games (
    game_id TEXT PRIMARY KEY,
    schema_version INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    phase TEXT NOT NULL,
    terminal_reason TEXT,
    flow TEXT NOT NULL,
    opponent_mode TEXT NOT NULL DEFAULT 'ai',
    board_size INTEGER NOT NULL,
    ruleset_preset TEXT NOT NULL DEFAULT 'chinese',
    komi REAL NOT NULL,
    handicap INTEGER NOT NULL,
    persona_id TEXT NOT NULL,
    human_sl_profile TEXT NOT NULL,
    explicit_rank_override TEXT,
    player_color TEXT NOT NULL DEFAULT 'B',
    engine_mode TEXT NOT NULL,
    theme TEXT NOT NULL,
    spoilers_enabled INTEGER NOT NULL DEFAULT 0,
    coaching_frequency TEXT NOT NULL,
    remark_style TEXT NOT NULL DEFAULT 'standard',
    recommendation_count INTEGER NOT NULL DEFAULT 5,
    ai_provider_id TEXT NOT NULL,
    ai_model TEXT,
    ai_thinking_level TEXT,
    winner TEXT,
    margin REAL,
    move_count INTEGER NOT NULL DEFAULT 0,
    latest_event_id INTEGER NOT NULL DEFAULT 0,
    rules_json TEXT NOT NULL,
    settings_extra_json TEXT NOT NULL DEFAULT '{}',
    dead_stones_json TEXT NOT NULL DEFAULT '[]',
    final_score_json TEXT,
    revision_checkpoints_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS game_moves (
    game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
    move_number INTEGER NOT NULL,
    color TEXT NOT NULL,
    vertex_x INTEGER,
    vertex_y INTEGER,
    sgf_coord TEXT NOT NULL,
    gtp_coord TEXT NOT NULL,
    is_pass INTEGER NOT NULL,
    captured_count INTEGER NOT NULL,
    PRIMARY KEY(game_id, move_number)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS game_turns (
    game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
    turn_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    turn_number INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    pre_turn_revision INTEGER NOT NULL,
    game_revision INTEGER NOT NULL,
    phase TEXT NOT NULL,
    player_color TEXT NOT NULL,
    player_move_number INTEGER NOT NULL,
    player_move_gtp TEXT NOT NULL,
    player_move_sgf TEXT NOT NULL,
    player_captured_count INTEGER NOT NULL,
    player_message TEXT,
    ai_color TEXT,
    ai_move_number INTEGER,
    ai_move_gtp TEXT,
    ai_move_sgf TEXT,
    ai_captured_count INTEGER NOT NULL DEFAULT 0,
    selected_candidate_id TEXT,
    ai_message TEXT,
    ai_mood TEXT,
    ai_coaching TEXT,
    fallback_used INTEGER,
    fallback_reason TEXT,
    player_move_quality TEXT,
    player_score_loss REAL,
    player_winrate_before REAL,
    player_winrate_after REAL,
    player_score_lead_before REAL,
    player_score_lead_after REAL,
    player_root_score_swing REAL,
    player_human_policy REAL,
    player_visits INTEGER,
    player_move_visits INTEGER,
    player_is_self_atari INTEGER,
    player_is_ko_capture INTEGER,
    player_adjacent_atari_count INTEGER,
    player_unknown_reason TEXT,
    rec_available INTEGER,
    rec_shown_at_commit INTEGER,
    rec_revealed_during_turn INTEGER,
    rec_count_shown INTEGER,
    rec_matched_shown_coord INTEGER,
    rec_move_source TEXT,
    rec_telemetry_source TEXT,
    rec_shown_coords_json TEXT,
    player_assessment_detail_json TEXT,
    ai_assessment_detail_json TEXT,
    recommended_next_moves_json TEXT,
    candidate_selection_telemetry_json TEXT,
    candidate_shortlist_json TEXT NOT NULL DEFAULT '[]',
    null_fields_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(game_id, turn_id)
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_game_turns_game_seq
    ON game_turns(game_id, seq);

  CREATE INDEX IF NOT EXISTS idx_game_turns_quality_rec
    ON game_turns(player_move_quality, rec_shown_at_commit);

  CREATE TABLE IF NOT EXISTS undo_events (
    game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
    undo_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    from_revision INTEGER NOT NULL,
    to_revision INTEGER NOT NULL,
    from_move_count INTEGER NOT NULL,
    to_move_count INTEGER NOT NULL,
    undone_move_count INTEGER NOT NULL,
    undone_turn_count INTEGER NOT NULL,
    undone_banter_count INTEGER NOT NULL,
    undone_moves_json TEXT NOT NULL DEFAULT '[]',
    undone_turns_json TEXT NOT NULL DEFAULT '[]',
    undone_banter_json TEXT NOT NULL DEFAULT '[]',
    undone_at TEXT NOT NULL,
    PRIMARY KEY(game_id, undo_id)
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_undo_events_game_seq
    ON undo_events(game_id, seq);

  CREATE TABLE IF NOT EXISTS banter_entries (
    game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    entry_id TEXT NOT NULL,
    turn_number INTEGER NOT NULL,
    turn_id TEXT NOT NULL,
    game_revision INTEGER NOT NULL,
    speaker_role TEXT NOT NULL,
    speaker_name TEXT NOT NULL,
    message TEXT NOT NULL,
    mood TEXT,
    coaching TEXT,
    theme TEXT,
    persona_id TEXT,
    contains_reminiscence_lore INTEGER NOT NULL DEFAULT 0,
    provider_id TEXT,
    model TEXT,
    fallback_used INTEGER,
    fallback_reason TEXT,
    null_fields_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    PRIMARY KEY(game_id, seq)
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_banter_persona_theme_lore
    ON banter_entries(persona_id, theme, contains_reminiscence_lore);

  CREATE TABLE IF NOT EXISTS artifacts (
    artifact_id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    scope_key TEXT NOT NULL,
    version INTEGER NOT NULL,
    parent_version INTEGER,
    game_id TEXT,
    game_rev INTEGER,
    confidence REAL,
    coverage TEXT,
    model_meta TEXT,
    theme TEXT NOT NULL DEFAULT 'xianxia',
    spoiler_eligible INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(category, scope_key, version)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS artifact_heads (
    category TEXT NOT NULL,
    scope_key TEXT NOT NULL,
    artifact_id TEXT NOT NULL REFERENCES artifacts(artifact_id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(category, scope_key)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS artifact_dependencies (
    artifact_id TEXT NOT NULL REFERENCES artifacts(artifact_id) ON DELETE CASCADE,
    source_game_id TEXT NOT NULL,
    source_game_rev INTEGER NOT NULL,
    source_artifact_id TEXT,
    PRIMARY KEY(artifact_id, source_game_id, source_game_rev)
  ) STRICT;

  CREATE VIRTUAL TABLE IF NOT EXISTS artifacts_fts USING fts5(
    artifact_id UNINDEXED,
    category,
    scope_key,
    summary,
    tokenize='porter unicode61'
  );

  CREATE TABLE IF NOT EXISTS journal_entries (
    entry_id TEXT PRIMARY KEY,
    game_id TEXT,
    move_no INTEGER,
    source_artifact_id TEXT,
    concept_tags TEXT NOT NULL DEFAULT '[]',
    board_snapshot TEXT,
    relevant_dialogue TEXT,
    player_note TEXT NOT NULL,
    mentor_reflection TEXT,
    confirmed_by_player INTEGER NOT NULL DEFAULT 1,
    theme TEXT NOT NULL DEFAULT 'xianxia',
    spoiler_eligible INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS jobs (
    job_id TEXT PRIMARY KEY,
    idempotency_key TEXT UNIQUE NOT NULL,
    kind TEXT NOT NULL,
    game_id TEXT,
    game_rev INTEGER,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    run_after TEXT NOT NULL,
    lease_until TEXT,
    lease_token TEXT,
    error TEXT,
    payload TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_jobs_status_run_after
    ON jobs(status, run_after);

  CREATE TABLE IF NOT EXISTS backup_meta (
    key TEXT PRIMARY KEY,
    value_int INTEGER NOT NULL
  ) STRICT;

  INSERT OR IGNORE INTO backup_meta (key, value_int) VALUES ('change_generation', 0);

  CREATE TABLE IF NOT EXISTS backup_runs (
    run_id TEXT PRIMARY KEY,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    snapshot_sha256 TEXT,
    integrity_ok INTEGER NOT NULL DEFAULT 0,
    games_count INTEGER NOT NULL DEFAULT 0,
    turns_count INTEGER NOT NULL DEFAULT 0,
    artifacts_count INTEGER NOT NULL DEFAULT 0,
    journal_count INTEGER NOT NULL DEFAULT 0,
    db_bytes INTEGER,
    change_generation INTEGER NOT NULL DEFAULT 0,
    commit_sha TEXT,
    error TEXT
  ) STRICT;
`;
