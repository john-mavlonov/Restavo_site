import crypto from 'node:crypto';
import type { PgDatabase } from './client.ts';

export interface PgMigrationDefinition {
  version: string;
  name: string;
  sql: string;
}

export interface AppliedMigrationRecord {
  version: string;
  name: string;
  checksumSha256: string;
  appliedAt: string;
}

export interface IntegrityCheckItem {
  id: string;
  label: string;
  passed: boolean;
  details: string;
}

export interface DatabaseIntegrityReport {
  ok: boolean;
  checkedAt: string;
  engineVersion: string;
  mode: 'pg_pool' | 'embedded_pglite';
  appliedMigrationsCount: number;
  checks: IntegrityCheckItem[];
  tableCounts: Record<string, number>;
  financialTotals: {
    ordersCount: number;
    ordersTotalSum: number;
    ordersBonusSpentSum: number;
    customersCount: number;
    customersBonusBalanceSum: number;
    paymentsCount: number;
    paymentsAmountSum: number;
  };
}

export const DOMAIN_TABLE_NAMES = [
  'users',
  'integrations_config',
  'branches',
  'categories',
  'modifier_groups',
  'products',
  'customers',
  'orders',
  'order_status_events',
  'promotions',
  'campaigns',
  'content_pages',
  'app_settings',
  'app_logs',
  'used_sso_jtis',
  'payments',
  'telegram_notifications',
  'bonus_transactions',
  'funnel_events',
  'guest_reviews',
  'custom_svg_icons',
  'icon_revisions',
  'idempotency_keys',
  'api_error_events',
  'outbox_events',
  'background_jobs',
  'staff_sessions',
  'staff_mfa_recovery_codes',
  'mfa_challenges',
  'staff_invitations',
  'password_reset_tokens',
  'vault_secrets',
  'vault_audit_logs',
  'rbac_roles',
  'rbac_user_roles',
  'rbac_user_overrides',
  'rbac_approval_requests',
  'security_anomaly_events',
  'webhook_replay_guard',
  'checkout_quotes',
  'checkout_holds',
  'order_revisions',
  'payment_accounts',
  'payment_webhooks_log',
  'refund_operations',
  'bonus_lots',
  'bonus_ledger_entries',
  'customer_identities',
  'guest_sessions',
  'sms_delivery_logs',
  'loyalty_tier_overrides',
  'promotion_redemptions',
  'campaign_deliveries',
  'couriers',
  'order_dispatches',
  'sla_alerts',
  'daily_analytics_snapshots',
  'media_assets',
  'content_page_revisions',
  'outgoing_webhooks',
  'webhook_deliveries',
  'pos_sku_mappings',
  'pos_order_syncs',
  'catalog_collections',
  'product_popularity_stats',
  'catalog_import_jobs',
  'promotion_combos',
  'promo_codes',
  'promo_code_reservations',
  'personal_offer_claims',
  'web_push_subscriptions',
  'cabinet_notifications',
  'marketing_automations',
  'automation_runs',
  'customer_offer_dismissals',
] as const;

export const PG_MIGRATIONS: PgMigrationDefinition[] = [
  {
    version: '001',
    name: 'initial_postgresql_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        branch_ids_json TEXT NOT NULL DEFAULT '[]',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        last_active_at TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS integrations_config (
        provider TEXT PRIMARY KEY,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        public_config_json TEXT NOT NULL DEFAULT '{}',
        secrets_enc_json TEXT NOT NULL DEFAULT '{}',
        last_tested_at TEXT,
        last_test_ok BOOLEAN,
        last_test_message TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        city TEXT NOT NULL,
        address TEXT NOT NULL,
        lat DOUBLE PRECISION,
        lon DOUBLE PRECISION,
        phone TEXT NOT NULL,
        timezone TEXT NOT NULL,
        status TEXT NOT NULL,
        schedule_summary TEXT NOT NULL,
        open_time TEXT,
        close_time TEXT,
        preorder_days_ahead INTEGER NOT NULL DEFAULT 2 CHECK (preorder_days_ahead >= 0),
        slot_interval_minutes INTEGER NOT NULL DEFAULT 30 CHECK (slot_interval_minutes >= 5),
        delivery_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        pickup_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        preorder_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        prep_minutes INTEGER NOT NULL DEFAULT 25 CHECK (prep_minutes >= 0),
        payment_cash BOOLEAN NOT NULL DEFAULT TRUE,
        payment_terminal BOOLEAN NOT NULL DEFAULT TRUE,
        payment_transfer BOOLEAN NOT NULL DEFAULT FALSE,
        telegram_chat_id TEXT NOT NULL DEFAULT '',
        zones_json TEXT NOT NULL DEFAULT '[]',
        sort_order INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        visible BOOLEAN NOT NULL DEFAULT TRUE,
        cover_image TEXT,
        schedule_json TEXT NOT NULL,
        group_modifier_ids_json TEXT NOT NULL DEFAULT '[]',
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS modifier_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        min_select INTEGER NOT NULL DEFAULT 0 CHECK (min_select >= 0),
        max_select INTEGER NOT NULL DEFAULT 1 CHECK (max_select >= 0),
        is_template BOOLEAN NOT NULL DEFAULT FALSE,
        template_category TEXT,
        options_json TEXT NOT NULL DEFAULT '[]',
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        short_description TEXT NOT NULL DEFAULT '',
        full_description TEXT NOT NULL DEFAULT '',
        ingredients TEXT NOT NULL DEFAULT '',
        allergens_json TEXT NOT NULL DEFAULT '[]',
        image TEXT,
        accent_gradient TEXT,
        price INTEGER NOT NULL CHECK (price >= 0),
        old_price INTEGER CHECK (old_price IS NULL OR old_price >= 0),
        weight_grams INTEGER NOT NULL DEFAULT 0 CHECK (weight_grams >= 0),
        pieces_count INTEGER CHECK (pieces_count IS NULL OR pieces_count >= 0),
        kcal INTEGER NOT NULL DEFAULT 0 CHECK (kcal >= 0),
        protein INTEGER NOT NULL DEFAULT 0 CHECK (protein >= 0),
        fat INTEGER NOT NULL DEFAULT 0 CHECK (fat >= 0),
        carbs INTEGER NOT NULL DEFAULT 0 CHECK (carbs >= 0),
        badges_json TEXT NOT NULL DEFAULT '[]',
        in_stock BOOLEAN NOT NULL DEFAULT TRUE,
        modifier_group_ids_json TEXT NOT NULL DEFAULT '[]',
        upsell_product_ids_json TEXT NOT NULL DEFAULT '[]',
        branch_overrides_json TEXT NOT NULL DEFAULT '[]',
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        birthday TEXT,
        saved_addresses_json TEXT NOT NULL DEFAULT '[]',
        orders_count INTEGER NOT NULL DEFAULT 0 CHECK (orders_count >= 0),
        total_spent INTEGER NOT NULL DEFAULT 0 CHECK (total_spent >= 0),
        avg_check INTEGER NOT NULL DEFAULT 0 CHECK (avg_check >= 0),
        bonus_balance INTEGER NOT NULL DEFAULT 0 CHECK (bonus_balance >= 0),
        days_since_last_order INTEGER NOT NULL DEFAULT 0 CHECK (days_since_last_order >= 0),
        favorite_dish TEXT NOT NULL DEFAULT '',
        operator_note TEXT NOT NULL DEFAULT '',
        telegram_connected BOOLEAN NOT NULL DEFAULT FALSE,
        segment TEXT NOT NULL DEFAULT 'new',
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        order_number TEXT NOT NULL UNIQUE,
        branch_id TEXT NOT NULL REFERENCES branches(id),
        customer_id TEXT,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        fulfillment TEXT NOT NULL,
        address TEXT,
        comment TEXT,
        preorder_slot TEXT,
        status TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        payment_status TEXT NOT NULL,
        items_json TEXT NOT NULL,
        subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
        discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
        bonus_spent INTEGER NOT NULL DEFAULT 0 CHECK (bonus_spent >= 0),
        delivery_fee INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
        total INTEGER NOT NULL CHECK (total >= 0),
        applied_promo_title TEXT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        created_at_ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        sla_minutes INTEGER NOT NULL DEFAULT 1,
        cancel_reason TEXT,
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS order_status_events (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        at TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        note TEXT,
        seq INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS promotions (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS campaigns (
        id TEXT PRIMARY KEY,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS content_pages (
        id TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL DEFAULT 0,
        data_json TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        revision INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS app_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        level TEXT NOT NULL,
        source TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS used_sso_jtis (
        jti TEXT PRIMARY KEY,
        expires_at_sec BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        order_number TEXT NOT NULL,
        provider TEXT NOT NULL,
        mode TEXT NOT NULL,
        external_payment_id TEXT,
        amount INTEGER NOT NULL CHECK (amount >= 0),
        status TEXT NOT NULL,
        confirmation_url TEXT,
        sandbox_token TEXT,
        qr_payload TEXT,
        refund_id TEXT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telegram_notifications (
        id TEXT PRIMARY KEY,
        order_id TEXT,
        order_number TEXT,
        branch_id TEXT NOT NULL,
        branch_name TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message_id TEXT,
        text TEXT NOT NULL,
        buttons_json TEXT NOT NULL DEFAULT '[]',
        mode TEXT NOT NULL,
        delivery_status TEXT NOT NULL,
        error_text TEXT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bonus_transactions (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        order_id TEXT,
        order_number TEXT,
        type TEXT NOT NULL,
        amount INTEGER NOT NULL,
        balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
        reason TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS funnel_events (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        branch_id TEXT,
        product_id TEXT,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS guest_reviews (
        id TEXT PRIMARY KEY,
        order_id TEXT,
        order_number TEXT,
        branch_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
        comment TEXT NOT NULL,
        published BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS custom_svg_icons (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        adapt_color BOOLEAN NOT NULL DEFAULT TRUE,
        svg_data_json TEXT NOT NULL,
        raw_sanitized_svg TEXT NOT NULL,
        byte_size INTEGER NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS icon_revisions (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        actor_name TEXT NOT NULL DEFAULT 'Система',
        config_json TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `,
  },
  {
    version: '002',
    name: 'operational_indexes_and_constraints',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_orders_branch_status ON orders(branch_id, status);
      CREATE INDEX IF NOT EXISTS idx_orders_created_ms ON orders(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_orders_number_upper ON orders(UPPER(order_number));
      CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_status_events(order_id, seq);
      CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
      CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
      CREATE INDEX IF NOT EXISTS idx_payments_external ON payments(external_payment_id);
      CREATE INDEX IF NOT EXISTS idx_tg_branch_ms ON telegram_notifications(branch_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_tg_order ON telegram_notifications(order_id);
      CREATE INDEX IF NOT EXISTS idx_bonus_tx_customer ON bonus_transactions(customer_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_bonus_tx_order_type ON bonus_transactions(order_id, type);
      CREATE INDEX IF NOT EXISTS idx_funnel_type_ms ON funnel_events(event_type, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_reviews_pub_ms ON guest_reviews(published, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_reviews_order_upper ON guest_reviews(UPPER(order_number));
      CREATE INDEX IF NOT EXISTS idx_icon_revisions_ver ON icon_revisions(version DESC);
      CREATE INDEX IF NOT EXISTS idx_app_logs_created_ms ON app_logs(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_used_sso_jtis_exp ON used_sso_jtis(expires_at_sec);
      CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email));
    `,
  },
  {
    version: '003',
    name: 'api_platform_idempotency_and_errors',
    sql: `
      CREATE TABLE IF NOT EXISTS idempotency_keys (
        scope TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed')),
        response_status INTEGER,
        response_body_json TEXT,
        request_id TEXT,
        created_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT NOT NULL,
        PRIMARY KEY (scope, idempotency_key)
      );

      CREATE TABLE IF NOT EXISTS api_error_events (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        error_code TEXT NOT NULL,
        category TEXT NOT NULL,
        message TEXT NOT NULL,
        actor_role TEXT,
        field_errors_json TEXT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_idempotency_expires_ms ON idempotency_keys(expires_at_ms);
      CREATE INDEX IF NOT EXISTS idx_idempotency_created_ms ON idempotency_keys(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_api_errors_created_ms ON api_error_events(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_api_errors_request_id ON api_error_events(request_id);
      CREATE INDEX IF NOT EXISTS idx_api_errors_code ON api_error_events(error_code);
    `,
  },
  {
    version: '004',
    name: 'outbox_events_and_background_jobs',
    sql: `
      CREATE TABLE IF NOT EXISTS outbox_events (
        seq BIGSERIAL PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        event_type TEXT NOT NULL,
        event_version INTEGER NOT NULL DEFAULT 1,
        aggregate_type TEXT NOT NULL,
        aggregate_id TEXT NOT NULL,
        branch_id TEXT,
        visibility TEXT NOT NULL CHECK (visibility IN ('public', 'admin', 'internal')),
        payload_json TEXT NOT NULL,
        trace_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at_ms BIGINT NOT NULL,
        published_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS background_jobs (
        id TEXT PRIMARY KEY,
        job_type TEXT NOT NULL,
        queue TEXT NOT NULL DEFAULT 'default',
        priority INTEGER NOT NULL DEFAULT 50,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'dead_letter')),
        payload_json TEXT NOT NULL DEFAULT '{}',
        run_at_ms BIGINT NOT NULL,
        lease_owner TEXT,
        lease_expires_at_ms BIGINT,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
        backoff_sec INTEGER NOT NULL DEFAULT 15 CHECK (backoff_sec >= 1),
        idempotency_key TEXT,
        depends_on TEXT,
        progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
        last_error TEXT,
        result_json TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at_ms BIGINT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at_ms BIGINT NOT NULL,
        completed_at_ms BIGINT
      );

      CREATE INDEX IF NOT EXISTS idx_outbox_visibility_seq ON outbox_events(visibility, seq ASC);
      CREATE INDEX IF NOT EXISTS idx_outbox_unpublished ON outbox_events(seq ASC) WHERE published_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_outbox_created_ms ON outbox_events(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_claim ON background_jobs(status, priority DESC, run_at_ms ASC);
      CREATE INDEX IF NOT EXISTS idx_jobs_lease ON background_jobs(status, lease_expires_at_ms ASC);
      CREATE INDEX IF NOT EXISTS idx_jobs_created_ms ON background_jobs(created_at_ms DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_idempotency_active
        ON background_jobs(idempotency_key)
        WHERE idempotency_key IS NOT NULL AND status IN ('queued', 'running', 'completed');
    `,
  },
  {
    version: '005',
    name: 'staff_security_mfa_sessions_and_vault',
    sql: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret_enc TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_last_totp_step BIGINT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until_ms BIGINT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS access_expires_at_ms BIGINT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_break_glass BOOLEAN NOT NULL DEFAULT FALSE;

      CREATE TABLE IF NOT EXISTS staff_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        auth_method TEXT NOT NULL DEFAULT 'password',
        ip_address TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at_ms BIGINT NOT NULL,
        last_active_at_ms BIGINT NOT NULL,
        idle_expires_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT NOT NULL,
        revoked_at_ms BIGINT,
        revoked_reason TEXT,
        mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
        step_up_verified_at_ms BIGINT
      );

      CREATE TABLE IF NOT EXISTS staff_mfa_recovery_codes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        used_at_ms BIGINT
      );

      CREATE TABLE IF NOT EXISTS mfa_challenges (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        ip_address TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        created_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT NOT NULL,
        consumed_at_ms BIGINT
      );

      CREATE TABLE IF NOT EXISTS staff_invitations (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        branch_ids_json TEXT NOT NULL DEFAULT '[]',
        token_hash TEXT NOT NULL UNIQUE,
        created_by TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT NOT NULL,
        accepted_at_ms BIGINT,
        revoked_at_ms BIGINT,
        access_expires_at_ms BIGINT,
        is_break_glass BOOLEAN NOT NULL DEFAULT FALSE
      );

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        created_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT NOT NULL,
        used_at_ms BIGINT
      );

      CREATE TABLE IF NOT EXISTS vault_secrets (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'system',
        secret_key TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        key_version INTEGER NOT NULL DEFAULT 1,
        aad TEXT NOT NULL,
        masked_preview TEXT NOT NULL DEFAULT '••••',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        rotated_at TIMESTAMPTZ,
        updated_by TEXT NOT NULL DEFAULT 'system',
        UNIQUE (scope, provider, secret_key)
      );

      CREATE TABLE IF NOT EXISTS vault_audit_logs (
        id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        actor_id TEXT NOT NULL DEFAULT 'system',
        actor_name TEXT NOT NULL DEFAULT 'Система',
        scope TEXT NOT NULL,
        secret_key TEXT NOT NULL,
        key_version INTEGER NOT NULL DEFAULT 1,
        details TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_staff_sessions_user ON staff_sessions(user_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_staff_sessions_active ON staff_sessions(revoked_at_ms, expires_at_ms);
      CREATE INDEX IF NOT EXISTS idx_mfa_recovery_user ON staff_mfa_recovery_codes(user_id);
      CREATE INDEX IF NOT EXISTS idx_mfa_challenges_exp ON mfa_challenges(expires_at_ms);
      CREATE INDEX IF NOT EXISTS idx_staff_invites_email ON staff_invitations(LOWER(email));
      CREATE INDEX IF NOT EXISTS idx_pwd_reset_user ON password_reset_tokens(user_id, expires_at_ms);
      CREATE INDEX IF NOT EXISTS idx_vault_secrets_scope ON vault_secrets(scope, provider);
      CREATE INDEX IF NOT EXISTS idx_vault_audit_created ON vault_audit_logs(created_at DESC);
    `,
  },
  {
    version: '006',
    name: 'granular_rbac_and_defense_in_depth',
    sql: `
      CREATE TABLE IF NOT EXISTS rbac_roles (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
        branch_scoped INTEGER NOT NULL DEFAULT 1 CHECK (branch_scoped IN (0, 1)),
        permissions_json TEXT NOT NULL DEFAULT '[]',
        limits_json TEXT NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS rbac_user_roles (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES rbac_roles(id) ON DELETE CASCADE,
        assigned_by TEXT NOT NULL DEFAULT 'system',
        expires_at_ms BIGINT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, role_id)
      );

      CREATE TABLE IF NOT EXISTS rbac_user_overrides (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission_key TEXT NOT NULL,
        effect TEXT NOT NULL CHECK (effect IN ('allow', 'deny')),
        reason TEXT NOT NULL DEFAULT '',
        expires_at_ms BIGINT,
        created_by TEXT NOT NULL DEFAULT 'system',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS rbac_approval_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        action_key TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        branch_id TEXT,
        amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        payload_json TEXT NOT NULL DEFAULT '{}',
        decided_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        decided_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS security_anomaly_events (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'high', 'critical')),
        ip_address TEXT NOT NULL DEFAULT '',
        user_id TEXT,
        path TEXT NOT NULL DEFAULT '',
        details TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS webhook_replay_guard (
        provider TEXT NOT NULL,
        event_key TEXT NOT NULL,
        received_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT NOT NULL,
        PRIMARY KEY (provider, event_key)
      );

      CREATE INDEX IF NOT EXISTS idx_rbac_user_roles_user ON rbac_user_roles(user_id);
      CREATE INDEX IF NOT EXISTS idx_rbac_user_overrides_user ON rbac_user_overrides(user_id, permission_key);
      CREATE INDEX IF NOT EXISTS idx_rbac_approvals_status ON rbac_approval_requests(status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_security_anomalies_created ON security_anomaly_events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_security_anomalies_cat ON security_anomaly_events(category, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_webhook_replay_exp ON webhook_replay_guard(expires_at_ms);
    `,
  },
  {
    version: '007',
    name: 'licensing_sso_and_entitlements',
    sql: `
      CREATE TABLE IF NOT EXISTS instance_identity (
        id TEXT PRIMARY KEY,
        instance_id TEXT NOT NULL UNIQUE,
        tenant_id TEXT NOT NULL DEFAULT 'tenant-default',
        tenant_name TEXT NOT NULL DEFAULT 'Kuro & Rice',
        subscription_id TEXT NOT NULL DEFAULT 'sub-bootstrap',
        domain TEXT NOT NULL DEFAULT 'localhost',
        app_version TEXT NOT NULL DEFAULT '2.0.0',
        central_platform_url TEXT NOT NULL DEFAULT '',
        enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        rebound_at TIMESTAMPTZ,
        heartbeat_status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (heartbeat_status IN ('ok', 'offline', 'unconfigured', 'error')),
        last_heartbeat_at TIMESTAMPTZ,
        last_heartbeat_error TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sso_trusted_keys (
        kid TEXT PRIMARY KEY,
        issuer TEXT NOT NULL DEFAULT 'restavo-central',
        public_key_pem TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rotated', 'revoked')),
        label TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        revoked_at TIMESTAMPTZ
      );

      CREATE TABLE IF NOT EXISTS license_leases (
        id TEXT PRIMARY KEY,
        lease_id TEXT NOT NULL UNIQUE,
        kid TEXT NOT NULL,
        instance_id TEXT NOT NULL,
        plan_code TEXT NOT NULL DEFAULT 'growth',
        plan_name TEXT NOT NULL DEFAULT 'RESTAVO Growth',
        issued_at_ms BIGINT NOT NULL,
        paid_until_ms BIGINT NOT NULL,
        grace_until_ms BIGINT NOT NULL,
        monotonic_seen_at_ms BIGINT NOT NULL,
        suspended BOOLEAN NOT NULL DEFAULT FALSE,
        entitlements_json TEXT NOT NULL DEFAULT '{}',
        limits_json TEXT NOT NULL DEFAULT '{}',
        signature_b64 TEXT NOT NULL DEFAULT '',
        raw_payload_b64 TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT 'enrollment_bootstrap' CHECK (source IN ('central_heartbeat', 'manual_upload', 'enrollment_bootstrap')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS license_mode_history (
        id TEXT PRIMARY KEY,
        previous_mode TEXT NOT NULL,
        next_mode TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL DEFAULT 'system',
        lease_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_sso_trusted_keys_status ON sso_trusted_keys(status);
      CREATE INDEX IF NOT EXISTS idx_license_leases_active ON license_leases(is_active, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_license_mode_history_created ON license_mode_history(created_at DESC);
    `,
  },
  {
    version: '008',
    name: 'checkout_quotes_holds_and_test_isolation',
    sql: `
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS quote_id TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS source_channel TEXT NOT NULL DEFAULT 'web';
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_expires_at_ms BIGINT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_consent_required BOOLEAN NOT NULL DEFAULT FALSE;

      CREATE TABLE IF NOT EXISTS checkout_quotes (
        id TEXT PRIMARY KEY,
        quote_hash TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        customer_id TEXT,
        fulfillment TEXT NOT NULL,
        source_channel TEXT NOT NULL DEFAULT 'web',
        is_test BOOLEAN NOT NULL DEFAULT FALSE,
        request_json TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
        discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
        bonus_spent NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (bonus_spent >= 0),
        delivery_fee NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
        total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total >= 0),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'confirmed', 'expired', 'superseded')),
        confirmed_order_id TEXT,
        created_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS checkout_holds (
        id TEXT PRIMARY KEY,
        order_id TEXT REFERENCES orders(id) ON DELETE CASCADE,
        quote_id TEXT NOT NULL,
        hold_type TEXT NOT NULL CHECK (hold_type IN ('slot', 'promo_code', 'personal_promo', 'bonus', 'payment')),
        resource_key TEXT NOT NULL,
        amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'captured', 'released', 'expired')),
        expires_at_ms BIGINT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS order_revisions (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        actor_name TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        price_policy TEXT NOT NULL DEFAULT 'recalculate_current',
        previous_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
        new_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
        delta_rub NUMERIC(12, 2) NOT NULL DEFAULT 0,
        consent_required BOOLEAN NOT NULL DEFAULT FALSE,
        adjustment_type TEXT NOT NULL DEFAULT 'none' CHECK (adjustment_type IN ('none', 'surcharge_required', 'partial_refund_required')),
        diff_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_orders_is_test ON orders(is_test, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_orders_quote_id ON orders(quote_id);
      CREATE INDEX IF NOT EXISTS idx_checkout_quotes_status_exp ON checkout_quotes(status, expires_at_ms);
      CREATE INDEX IF NOT EXISTS idx_checkout_holds_order ON checkout_holds(order_id);
      CREATE INDEX IF NOT EXISTS idx_checkout_holds_status_exp ON checkout_holds(status, expires_at_ms);
      CREATE INDEX IF NOT EXISTS idx_order_revisions_order ON order_revisions(order_id, revision DESC);
    `,
  },
  {
    version: '009',
    name: 'payment_gateway_accounts_rules_webhooks_refunds',
    sql: `
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS account_id TEXT;
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'RUB';
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_status TEXT NOT NULL DEFAULT '';
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS last_error TEXT NOT NULL DEFAULT '';
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS reconciled_at_ms BIGINT;
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS refunded_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0);

      ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0);

      CREATE TABLE IF NOT EXISTS payment_accounts (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL CHECK (provider IN ('yookassa', 'tbank_sbp')),
        label TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'test' CHECK (mode IN ('live', 'test')),
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        priority INTEGER NOT NULL DEFAULT 100,
        branch_ids_json TEXT NOT NULL DEFAULT '[]',
        api_base_url TEXT NOT NULL DEFAULT '',
        shop_id TEXT NOT NULL DEFAULT '',
        terminal_key TEXT NOT NULL DEFAULT '',
        secret_configured BOOLEAN NOT NULL DEFAULT FALSE,
        secret_masked TEXT NOT NULL DEFAULT '',
        health_status TEXT NOT NULL DEFAULT 'untested' CHECK (health_status IN ('ok', 'error', 'untested')),
        last_health_check_at TEXT,
        last_health_error TEXT NOT NULL DEFAULT '',
        created_at_ms BIGINT NOT NULL,
        updated_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_webhooks_log (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        account_id TEXT,
        event_key TEXT NOT NULL,
        external_payment_id TEXT NOT NULL DEFAULT '',
        order_id TEXT,
        order_number TEXT,
        provider_status TEXT NOT NULL DEFAULT '',
        amount_rub NUMERIC(12, 2),
        currency TEXT NOT NULL DEFAULT 'RUB',
        outcome TEXT NOT NULL CHECK (outcome IN ('processed', 'ignored_non_final', 'duplicate', 'rejected_signature', 'rejected_mismatch', 'not_found', 'error')),
        reason TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS refund_operations (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        order_number TEXT NOT NULL,
        payment_id TEXT REFERENCES payments(id) ON DELETE CASCADE,
        account_id TEXT,
        provider TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'sandbox',
        idempotency_key TEXT NOT NULL UNIQUE,
        amount_rub NUMERIC(12, 2) NOT NULL CHECK (amount_rub > 0),
        currency TEXT NOT NULL DEFAULT 'RUB',
        reason_code TEXT NOT NULL DEFAULT 'operator_refund',
        reason TEXT NOT NULL DEFAULT '',
        items_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'unknown')),
        external_refund_id TEXT,
        provider_http_status INTEGER,
        provider_error TEXT NOT NULL DEFAULT '',
        bonus_restored INTEGER NOT NULL DEFAULT 0 CHECK (bonus_restored >= 0),
        cashback_reversed INTEGER NOT NULL DEFAULT 0 CHECK (cashback_reversed >= 0),
        discount_adjusted NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_adjusted >= 0),
        actor_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at_ms BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_payment_accounts_provider ON payment_accounts(provider, enabled, priority DESC);
      CREATE INDEX IF NOT EXISTS idx_payment_webhooks_created ON payment_webhooks_log(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_payment_webhooks_ext ON payment_webhooks_log(external_payment_id);
      CREATE INDEX IF NOT EXISTS idx_refund_ops_order ON refund_operations(order_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_refund_ops_payment ON refund_operations(payment_id, status);
      CREATE INDEX IF NOT EXISTS idx_payments_status_upd ON payments(status, updated_at_ms);
    `,
  },
  {
    version: '010',
    name: 'bonus_ledger_lots_and_sms_guest_auth',
    sql: `
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS bonus_held INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS loyalty_snapshot_json TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS cashback_eligible_at_ms BIGINT;

      CREATE TABLE IF NOT EXISTS bonus_lots (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL,
        source_ref TEXT,
        original_amount INTEGER NOT NULL CHECK (original_amount > 0),
        remaining_amount INTEGER NOT NULL CHECK (remaining_amount >= 0),
        held_amount INTEGER NOT NULL DEFAULT 0 CHECK (held_amount >= 0),
        expires_at_ms BIGINT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'depleted', 'expired')),
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bonus_ledger_entries (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        lot_id TEXT REFERENCES bonus_lots(id) ON DELETE SET NULL,
        order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
        order_number TEXT,
        refund_operation_id TEXT,
        entry_type TEXT NOT NULL CHECK (entry_type IN (
          'earn', 'hold', 'capture', 'release', 'spend',
          'refund_restore', 'cashback_reversal', 'expire',
          'manual_adjust', 'migration_opening'
        )),
        amount INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        reason TEXT NOT NULL DEFAULT '',
        actor_name TEXT NOT NULL DEFAULT 'system',
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customer_identities (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        identity_type TEXT NOT NULL CHECK (identity_type IN ('phone', 'telegram', 'email')),
        identity_value TEXT NOT NULL,
        verified_at_ms BIGINT NOT NULL,
        is_primary BOOLEAN NOT NULL DEFAULT TRUE,
        created_at_ms BIGINT NOT NULL,
        UNIQUE (identity_type, identity_value)
      );

      CREATE TABLE IF NOT EXISTS guest_sessions (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        phone_digits TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        user_agent TEXT NOT NULL DEFAULT '',
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        last_seen_at_ms BIGINT NOT NULL,
        expires_at_ms BIGINT NOT NULL,
        revoked_at_ms BIGINT
      );

      CREATE TABLE IF NOT EXISTS sms_delivery_logs (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL DEFAULT 'sms_ru',
        phone_digits TEXT NOT NULL,
        purpose TEXT NOT NULL DEFAULT 'guest_otp',
        status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'rate_limited')),
        provider_sms_id TEXT,
        provider_code TEXT,
        provider_error TEXT NOT NULL DEFAULT '',
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS loyalty_tier_overrides (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        tier_name TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        actor_name TEXT NOT NULL,
        expires_at_ms BIGINT,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bonus_lots_fifo ON bonus_lots(customer_id, status, expires_at_ms ASC NULLS LAST, created_at_ms ASC);
      CREATE INDEX IF NOT EXISTS idx_bonus_lots_exp ON bonus_lots(status, expires_at_ms);
      CREATE INDEX IF NOT EXISTS idx_bonus_ledger_cust ON bonus_ledger_entries(customer_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_bonus_ledger_order ON bonus_ledger_entries(order_id, entry_type);
      CREATE INDEX IF NOT EXISTS idx_guest_sessions_cust ON guest_sessions(customer_id, revoked_at_ms);
      CREATE INDEX IF NOT EXISTS idx_sms_logs_created ON sms_delivery_logs(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_tier_overrides_cust ON loyalty_tier_overrides(customer_id, active);
    `,
  },
  {
    version: '011',
    name: 'marketing_promos_rfm_campaigns',
    sql: `
      CREATE TABLE IF NOT EXISTS promotion_redemptions (
        id TEXT PRIMARY KEY,
        promotion_id TEXT NOT NULL,
        promo_code TEXT,
        order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
        order_number TEXT NOT NULL DEFAULT '',
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        phone_digits TEXT NOT NULL DEFAULT '',
        discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
        order_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (order_total >= 0),
        status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'redeemed', 'released')),
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at_ms BIGINT NOT NULL,
        UNIQUE (promotion_id, order_id)
      );

      CREATE TABLE IF NOT EXISTS campaign_deliveries (
        id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL,
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        customer_name TEXT NOT NULL DEFAULT '',
        phone_digits TEXT NOT NULL DEFAULT '',
        channel TEXT NOT NULL CHECK (channel IN ('telegram_bot', 'telegram_mini_app', 'sms_ru')),
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
        provider_message_id TEXT,
        error_message TEXT NOT NULL DEFAULT '',
        bonus_granted INTEGER NOT NULL DEFAULT 0 CHECK (bonus_granted >= 0),
        promo_code TEXT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        sent_at_ms BIGINT,
        UNIQUE (campaign_id, customer_id)
      );

      CREATE INDEX IF NOT EXISTS idx_promo_redemptions_promo_status ON promotion_redemptions(promotion_id, status);
      CREATE INDEX IF NOT EXISTS idx_promo_redemptions_cust ON promotion_redemptions(promotion_id, customer_id, status);
      CREATE INDEX IF NOT EXISTS idx_promo_redemptions_phone ON promotion_redemptions(promotion_id, phone_digits, status);
      CREATE INDEX IF NOT EXISTS idx_promo_redemptions_order ON promotion_redemptions(order_id);
      CREATE INDEX IF NOT EXISTS idx_promo_redemptions_created ON promotion_redemptions(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_camp ON campaign_deliveries(campaign_id, status);
      CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_cust ON campaign_deliveries(customer_id);
    `,
  },
  {
    version: '012',
    name: 'logistics_couriers_dispatches_sla',
    sql: `
      ALTER TABLE branches ADD COLUMN IF NOT EXISTS max_active_kitchen_orders INTEGER CHECK (max_active_kitchen_orders IS NULL OR max_active_kitchen_orders >= 1);
      ALTER TABLE branches ADD COLUMN IF NOT EXISTS warn_load_percent INTEGER NOT NULL DEFAULT 75 CHECK (warn_load_percent >= 10 AND warn_load_percent <= 100);
      ALTER TABLE branches ADD COLUMN IF NOT EXISTS overload_extra_minutes INTEGER NOT NULL DEFAULT 15 CHECK (overload_extra_minutes >= 0 AND overload_extra_minutes <= 180);
      ALTER TABLE branches ADD COLUMN IF NOT EXISTS auto_pause_on_overload BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE branches ADD COLUMN IF NOT EXISTS max_orders_per_preorder_slot INTEGER CHECK (max_orders_per_preorder_slot IS NULL OR max_orders_per_preorder_slot >= 1);
      ALTER TABLE branches ADD COLUMN IF NOT EXISTS sla_warn_minutes INTEGER NOT NULL DEFAULT 25 CHECK (sla_warn_minutes >= 5 AND sla_warn_minutes <= 360);
      ALTER TABLE branches ADD COLUMN IF NOT EXISTS sla_critical_minutes INTEGER NOT NULL DEFAULT 40 CHECK (sla_critical_minutes >= 10 AND sla_critical_minutes <= 720);

      ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_id TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_name TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_phone TEXT;

      CREATE TABLE IF NOT EXISTS couriers (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        vehicle_type TEXT NOT NULL DEFAULT 'car' CHECK (vehicle_type IN ('walk', 'bike', 'scooter', 'car')),
        status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'on_delivery', 'offline')),
        active BOOLEAN NOT NULL DEFAULT TRUE,
        max_concurrent_orders INTEGER NOT NULL DEFAULT 3 CHECK (max_concurrent_orders >= 1 AND max_concurrent_orders <= 20),
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS order_dispatches (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        order_number TEXT NOT NULL DEFAULT '',
        branch_id TEXT NOT NULL,
        courier_id TEXT REFERENCES couriers(id) ON DELETE SET NULL,
        courier_name TEXT NOT NULL DEFAULT '',
        courier_phone TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'picked_up', 'delivered', 'reassigned', 'cancelled')),
        assigned_by TEXT NOT NULL DEFAULT 'system',
        assigned_at TEXT NOT NULL,
        assigned_at_ms BIGINT NOT NULL,
        picked_up_at TEXT,
        picked_up_at_ms BIGINT,
        delivered_at TEXT,
        delivered_at_ms BIGINT,
        cod_expected NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cod_expected >= 0),
        cod_collected NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cod_collected >= 0),
        cod_method TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS sla_alerts (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        order_number TEXT NOT NULL DEFAULT '',
        branch_id TEXT NOT NULL,
        level TEXT NOT NULL CHECK (level IN ('warn', 'critical')),
        elapsed_minutes INTEGER NOT NULL CHECK (elapsed_minutes >= 0),
        threshold_minutes INTEGER NOT NULL CHECK (threshold_minutes >= 1),
        status_at_alert TEXT NOT NULL,
        notified_telegram BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        UNIQUE (order_id, level)
      );

      CREATE INDEX IF NOT EXISTS idx_couriers_branch_active ON couriers(branch_id, active, status);
      CREATE INDEX IF NOT EXISTS idx_order_dispatches_order ON order_dispatches(order_id, status);
      CREATE INDEX IF NOT EXISTS idx_order_dispatches_courier ON order_dispatches(courier_id, status);
      CREATE INDEX IF NOT EXISTS idx_order_dispatches_branch ON order_dispatches(branch_id, assigned_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_sla_alerts_branch ON sla_alerts(branch_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_sla_alerts_order ON sla_alerts(order_id);
    `,
  },
  {
    version: '013',
    name: 'analytics_daily_snapshots',
    sql: `
      CREATE TABLE IF NOT EXISTS daily_analytics_snapshots (
        snapshot_date TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        orders_count INTEGER NOT NULL DEFAULT 0 CHECK (orders_count >= 0),
        cancelled_count INTEGER NOT NULL DEFAULT 0 CHECK (cancelled_count >= 0),
        gross_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
        promo_discounts NUMERIC(14, 2) NOT NULL DEFAULT 0,
        bonus_discounts NUMERIC(14, 2) NOT NULL DEFAULT 0,
        delivery_fees NUMERIC(14, 2) NOT NULL DEFAULT 0,
        refunded_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
        net_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
        avg_check NUMERIC(12, 2) NOT NULL DEFAULT 0,
        online_paid_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
        cod_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
        sla_breaches_count INTEGER NOT NULL DEFAULT 0 CHECK (sla_breaches_count >= 0),
        unique_guests INTEGER NOT NULL DEFAULT 0 CHECK (unique_guests >= 0),
        computed_at TEXT NOT NULL,
        computed_at_ms BIGINT NOT NULL,
        PRIMARY KEY (snapshot_date, branch_id)
      );

      CREATE INDEX IF NOT EXISTS idx_daily_snapshots_branch_date
        ON daily_analytics_snapshots(branch_id, snapshot_date DESC);
    `,
  },
  {
    version: '014',
    name: 'cms_revisions_media_and_review_replies',
    sql: `
      ALTER TABLE guest_reviews
        ADD COLUMN IF NOT EXISTS reply_text TEXT NOT NULL DEFAULT '';
      ALTER TABLE guest_reviews
        ADD COLUMN IF NOT EXISTS replied_by TEXT;
      ALTER TABLE guest_reviews
        ADD COLUMN IF NOT EXISTS replied_at TEXT;

      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        filename TEXT NOT NULL UNIQUE,
        url TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
        sha256 TEXT NOT NULL DEFAULT '',
        alt_text TEXT NOT NULL DEFAULT '',
        folder TEXT NOT NULL DEFAULT 'general',
        uploaded_by TEXT NOT NULL DEFAULT 'system',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_media_assets_created
        ON media_assets(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_media_assets_folder
        ON media_assets(folder, created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS content_page_revisions (
        id TEXT PRIMARY KEY,
        page_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        title TEXT NOT NULL,
        slug TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('published', 'draft')),
        snapshot_json TEXT NOT NULL,
        actor_name TEXT NOT NULL DEFAULT 'system',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        UNIQUE (page_id, revision)
      );

      CREATE INDEX IF NOT EXISTS idx_content_page_revisions_page
        ON content_page_revisions(page_id, revision DESC);
    `,
  },
  {
    version: '015',
    name: 'webhooks_and_pos_sync',
    sql: `
      CREATE TABLE IF NOT EXISTS outgoing_webhooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        events_json TEXT NOT NULL DEFAULT '[]',
        branch_ids_json TEXT NOT NULL DEFAULT '[]',
        signing_secret_enc TEXT NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        timeout_ms INTEGER NOT NULL DEFAULT 5000 CHECK (timeout_ms >= 500 AND timeout_ms <= 30000),
        max_retries INTEGER NOT NULL DEFAULT 3 CHECK (max_retries >= 1 AND max_retries <= 10),
        last_status_code INTEGER,
        last_delivered_at TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        webhook_id TEXT NOT NULL REFERENCES outgoing_webhooks(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL,
        event_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'delivered', 'failed', 'dead')),
        http_status INTEGER,
        response_body TEXT NOT NULL DEFAULT '',
        error_message TEXT NOT NULL DEFAULT '',
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
        next_retry_at_ms BIGINT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        delivered_at TEXT
      );

      CREATE TABLE IF NOT EXISTS pos_sku_mappings (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL CHECK (provider IN ('iiko', 'frontpad')),
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        external_sku TEXT NOT NULL,
        external_name TEXT NOT NULL DEFAULT '',
        external_price NUMERIC(12, 2),
        sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TEXT NOT NULL,
        UNIQUE (provider, product_id)
      );

      CREATE TABLE IF NOT EXISTS pos_order_syncs (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL CHECK (provider IN ('iiko', 'frontpad')),
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        order_number TEXT NOT NULL DEFAULT '',
        branch_id TEXT NOT NULL DEFAULT '',
        external_order_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('queued', 'synced', 'failed', 'skipped')),
        request_payload_json TEXT NOT NULL DEFAULT '{}',
        response_json TEXT NOT NULL DEFAULT '{}',
        error_message TEXT NOT NULL DEFAULT '',
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        synced_at TEXT,
        UNIQUE (provider, order_id)
      );

      CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook ON webhook_deliveries(webhook_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_retry ON webhook_deliveries(status, next_retry_at_ms);
      CREATE INDEX IF NOT EXISTS idx_pos_sku_mappings_provider ON pos_sku_mappings(provider);
      CREATE INDEX IF NOT EXISTS idx_pos_order_syncs_created ON pos_order_syncs(created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_pos_order_syncs_status ON pos_order_syncs(provider, status);
    `,
  },
  {
    version: '016',
    name: 'catalog_merchandising_and_io',
    sql: `
      CREATE TABLE IF NOT EXISTS catalog_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL CHECK (mode IN ('manual', 'auto', 'hybrid')),
        match_mode TEXT NOT NULL DEFAULT 'all' CHECK (match_mode IN ('all', 'any')),
        rules_json TEXT NOT NULL DEFAULT '[]',
        manual_product_ids_json TEXT NOT NULL DEFAULT '[]',
        excluded_product_ids_json TEXT NOT NULL DEFAULT '[]',
        pinned_product_ids_json TEXT NOT NULL DEFAULT '[]',
        branch_ids_json TEXT NOT NULL DEFAULT '[]',
        schedule_json TEXT NOT NULL DEFAULT '{}',
        sort_order INTEGER NOT NULL DEFAULT 100,
        visible BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS product_popularity_stats (
        product_id TEXT PRIMARY KEY,
        confirmed_units_sold INTEGER NOT NULL DEFAULT 0 CHECK (confirmed_units_sold >= 0),
        confirmed_orders_count INTEGER NOT NULL DEFAULT 0 CHECK (confirmed_orders_count >= 0),
        confirmed_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
        co_purchase_json TEXT NOT NULL DEFAULT '{}',
        popularity_score NUMERIC(14, 2) NOT NULL DEFAULT 0,
        recalculated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS catalog_import_jobs (
        id TEXT PRIMARY KEY,
        format TEXT NOT NULL CHECK (format IN ('csv', 'xlsx', 'yml', 'json')),
        conflict_policy TEXT NOT NULL CHECK (conflict_policy IN ('upsert_by_external_id', 'update_only', 'create_only')),
        status TEXT NOT NULL CHECK (status IN ('completed', 'partial', 'failed')),
        total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
        created_count INTEGER NOT NULL DEFAULT 0 CHECK (created_count >= 0),
        updated_count INTEGER NOT NULL DEFAULT 0 CHECK (updated_count >= 0),
        skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
        error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
        errors_json TEXT NOT NULL DEFAULT '[]',
        actor_name TEXT NOT NULL DEFAULT 'system',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      ALTER TABLE products ADD COLUMN IF NOT EXISTS external_id TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS popularity_score NUMERIC(14, 2) NOT NULL DEFAULT 0;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS tags_json TEXT NOT NULL DEFAULT '[]';

      CREATE INDEX IF NOT EXISTS idx_products_external_id ON products(external_id) WHERE external_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_catalog_collections_sort ON catalog_collections(sort_order ASC, name ASC);
      CREATE INDEX IF NOT EXISTS idx_product_popularity_score ON product_popularity_stats(popularity_score DESC);
      CREATE INDEX IF NOT EXISTS idx_catalog_import_jobs_created ON catalog_import_jobs(created_at_ms DESC);
    `,
  },
  {
    version: '017',
    name: 'modifier_manager_extended_columns',
    sql: `
      ALTER TABLE modifier_groups ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE modifier_groups ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
      ALTER TABLE modifier_groups ADD COLUMN IF NOT EXISTS free_units_included INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE modifier_groups ADD COLUMN IF NOT EXISTS depends_on_json TEXT;

      CREATE INDEX IF NOT EXISTS idx_modifier_groups_sort ON modifier_groups(sort_order ASC, id ASC);
    `,
  },
  {
    version: '018',
    name: 'promotion_ast_combos_and_line_allocations',
    sql: `
      CREATE TABLE IF NOT EXISTS promotion_combos (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        mode TEXT NOT NULL DEFAULT 'fixed',
        pricing_mode TEXT NOT NULL DEFAULT 'fixed_price',
        price_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (price_value >= 0),
        image_url TEXT NOT NULL DEFAULT '',
        branch_ids_json TEXT NOT NULL DEFAULT '[]',
        slots_json TEXT NOT NULL DEFAULT '[]',
        auto_bundle_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_promotion_combos_status_sort
        ON promotion_combos(status, sort_order ASC, id ASC);

      ALTER TABLE orders ADD COLUMN IF NOT EXISTS line_allocations_json TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    version: '019',
    name: 'promo_codes_personal_offers_channels_automations',
    sql: `
      CREATE TABLE IF NOT EXISTS promo_codes (
        id TEXT PRIMARY KEY,
        promotion_id TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL DEFAULT 'public' CHECK (kind IN ('public', 'private', 'personal', 'single_use', 'partner')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'exhausted', 'expired', 'archived')),
        max_uses INTEGER CHECK (max_uses IS NULL OR max_uses >= 1),
        max_uses_per_customer INTEGER CHECK (max_uses_per_customer IS NULL OR max_uses_per_customer >= 1),
        used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
        assigned_customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        partner_name TEXT NOT NULL DEFAULT '',
        utm_source TEXT NOT NULL DEFAULT '',
        utm_medium TEXT NOT NULL DEFAULT '',
        utm_campaign TEXT NOT NULL DEFAULT '',
        expires_at TEXT,
        deep_link_path TEXT NOT NULL DEFAULT '',
        batch_id TEXT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS promo_code_reservations (
        id TEXT PRIMARY KEY,
        promo_code_id TEXT NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
        quote_id TEXT,
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        phone_digits TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'redeemed', 'released')),
        discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS personal_offer_claims (
        id TEXT PRIMARY KEY,
        offer_type TEXT NOT NULL CHECK (offer_type IN ('first_order', 'birthday')),
        identity_key TEXT NOT NULL,
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        claim_period_key TEXT NOT NULL,
        order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'redeemed', 'released')),
        birthday_snapshot TEXT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS web_push_subscriptions (
        id TEXT PRIMARY KEY,
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        phone_digits TEXT NOT NULL DEFAULT '',
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth_key TEXT NOT NULL,
        user_agent TEXT NOT NULL DEFAULT '',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cabinet_notifications (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        category TEXT NOT NULL DEFAULT 'marketing' CHECK (category IN ('marketing', 'operational')),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        promo_code TEXT,
        campaign_id TEXT,
        automation_id TEXT,
        read_at TEXT,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS marketing_automations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'archived')),
        trigger_event TEXT NOT NULL CHECK (trigger_event IN ('order_completed', 'abandoned_cart', 'segment_changed', 'birthday_upcoming', 'bonus_expiring')),
        conditions_json TEXT NOT NULL DEFAULT '[]',
        steps_json TEXT NOT NULL DEFAULT '[]',
        stop_on_goal TEXT NOT NULL DEFAULT 'order_created' CHECK (stop_on_goal IN ('order_created', 'none')),
        priority INTEGER NOT NULL DEFAULT 50,
        runs_count INTEGER NOT NULL DEFAULT 0 CHECK (runs_count >= 0),
        conversions_count INTEGER NOT NULL DEFAULT 0 CHECK (conversions_count >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS automation_runs (
        id TEXT PRIMARY KEY,
        automation_id TEXT NOT NULL REFERENCES marketing_automations(id) ON DELETE CASCADE,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        trigger_dedupe_key TEXT NOT NULL,
        step_id TEXT NOT NULL,
        step_index INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('scheduled', 'sent', 'skipped', 'stopped_goal', 'failed', 'dry_run')),
        channel TEXT,
        delivery_id TEXT,
        scheduled_for_ms BIGINT,
        executed_at_ms BIGINT,
        error_message TEXT NOT NULL DEFAULT '',
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        UNIQUE (automation_id, customer_id, trigger_dedupe_key, step_id)
      );

      CREATE TABLE IF NOT EXISTS customer_offer_dismissals (
        id TEXT PRIMARY KEY,
        identity_key TEXT NOT NULL,
        offer_key TEXT NOT NULL,
        dismissed_at TEXT NOT NULL,
        dismissed_at_ms BIGINT NOT NULL,
        UNIQUE (identity_key, offer_key)
      );

      ALTER TABLE customers ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_channels_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Europe/Moscow';
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS birth_date_locked_until TEXT;
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS birth_date_changes_count INTEGER NOT NULL DEFAULT 0;

      ALTER TABLE orders ADD COLUMN IF NOT EXISTS promo_code_id TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS campaign_id TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS utm_source TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS utm_medium TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS utm_campaign TEXT;

      ALTER TABLE campaign_deliveries DROP CONSTRAINT IF EXISTS campaign_deliveries_channel_check;
      ALTER TABLE campaign_deliveries ADD CONSTRAINT campaign_deliveries_channel_check
        CHECK (channel IN ('telegram_bot', 'telegram_mini_app', 'sms_ru', 'email_smtp', 'web_push', 'cabinet_inbox'));

      ALTER TABLE campaign_deliveries DROP CONSTRAINT IF EXISTS campaign_deliveries_status_check;
      ALTER TABLE campaign_deliveries ADD CONSTRAINT campaign_deliveries_status_check
        CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'skipped', 'skipped_unsubscribed', 'skipped_quiet_hours', 'skipped_freq_cap'));

      CREATE INDEX IF NOT EXISTS idx_promo_codes_promo ON promo_codes(promotion_id, status);
      CREATE INDEX IF NOT EXISTS idx_promo_codes_customer ON promo_codes(assigned_customer_id) WHERE assigned_customer_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_promo_code_res_code ON promo_code_reservations(promo_code_id, status);
      CREATE INDEX IF NOT EXISTS idx_promo_code_res_order ON promo_code_reservations(order_id);
      CREATE INDEX IF NOT EXISTS idx_personal_claims_lookup ON personal_offer_claims(offer_type, identity_key, claim_period_key, status);
      CREATE INDEX IF NOT EXISTS idx_personal_claims_order ON personal_offer_claims(order_id);
      CREATE INDEX IF NOT EXISTS idx_web_push_cust ON web_push_subscriptions(customer_id, active);
      CREATE INDEX IF NOT EXISTS idx_cabinet_notif_cust ON cabinet_notifications(customer_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_automation_runs_auto ON automation_runs(automation_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_orders_campaign_utm ON orders(campaign_id, utm_campaign, created_at_ms DESC);
    `,
  },
  {
    version: '020',
    name: 'guest_cabinet_addresses_favorites_referrals_crm',
    sql: `
      CREATE TABLE IF NOT EXISTS customer_addresses (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        label TEXT NOT NULL DEFAULT 'Дом',
        address TEXT NOT NULL,
        apartment TEXT NOT NULL DEFAULT '',
        entrance TEXT NOT NULL DEFAULT '',
        floor TEXT NOT NULL DEFAULT '',
        intercom TEXT NOT NULL DEFAULT '',
        comment TEXT NOT NULL DEFAULT '',
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customer_favorites (
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        PRIMARY KEY (customer_id, product_id)
      );

      CREATE TABLE IF NOT EXISTS customer_referrals (
        customer_id TEXT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
        code TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS referral_redemptions (
        id TEXT PRIMARY KEY,
        referrer_customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        referee_customer_id TEXT NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rewarded', 'rejected', 'cancelled')),
        referrer_bonus INTEGER NOT NULL DEFAULT 0 CHECK (referrer_bonus >= 0),
        referee_bonus INTEGER NOT NULL DEFAULT 0 CHECK (referee_bonus >= 0),
        referee_bonus_granted BOOLEAN NOT NULL DEFAULT FALSE,
        rejection_reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        rewarded_at TEXT
      );

      ALTER TABLE customers ADD COLUMN IF NOT EXISTS tags_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS blacklisted BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS blacklist_reason TEXT NOT NULL DEFAULT '';

      CREATE INDEX IF NOT EXISTS idx_customer_addresses_cust ON customer_addresses(customer_id, is_default DESC, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_customer_favorites_cust ON customer_favorites(customer_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_referral_redemptions_referrer ON referral_redemptions(referrer_customer_id, status, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_referral_redemptions_order ON referral_redemptions(order_id) WHERE order_id IS NOT NULL;
    `,
  },
  {
    version: '021',
    name: 'kds_stations_stock_limits_cash_shifts',
    sql: `
      CREATE TABLE IF NOT EXISTS kitchen_stations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        branch_id TEXT,
        category_ids_json TEXT NOT NULL DEFAULT '[]',
        target_prep_minutes INTEGER NOT NULL DEFAULT 12 CHECK (target_prep_minutes >= 1 AND target_prep_minutes <= 180),
        display_order INTEGER NOT NULL DEFAULT 0,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS order_kds_items (
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        line_key TEXT NOT NULL,
        station_id TEXT NOT NULL DEFAULT 'unassigned',
        product_id TEXT NOT NULL DEFAULT '',
        product_name TEXT NOT NULL DEFAULT '',
        quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'cooking', 'ready')),
        started_at_ms BIGINT,
        ready_at_ms BIGINT,
        bumped_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (order_id, line_key)
      );

      CREATE TABLE IF NOT EXISTS branch_stock_limits (
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        remaining_qty INTEGER CHECK (remaining_qty IS NULL OR remaining_qty >= 0),
        low_stock_threshold INTEGER NOT NULL DEFAULT 3 CHECK (low_stock_threshold >= 0 AND low_stock_threshold <= 500),
        auto_stopped BOOLEAN NOT NULL DEFAULT FALSE,
        stop_reason TEXT NOT NULL DEFAULT '',
        auto_restore_at_ms BIGINT,
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (branch_id, product_id)
      );

      CREATE TABLE IF NOT EXISTS cash_shifts (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
        opening_float NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (opening_float >= 0),
        expected_cash NUMERIC(12, 2) NOT NULL DEFAULT 0,
        actual_cash NUMERIC(12, 2),
        discrepancy NUMERIC(12, 2),
        orders_count INTEGER NOT NULL DEFAULT 0 CHECK (orders_count >= 0),
        cash_sales NUMERIC(12, 2) NOT NULL DEFAULT 0,
        card_courier_sales NUMERIC(12, 2) NOT NULL DEFAULT 0,
        online_sales NUMERIC(12, 2) NOT NULL DEFAULT 0,
        refunds_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
        pay_in_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
        pay_out_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
        opened_by TEXT NOT NULL DEFAULT '',
        opened_at TEXT NOT NULL,
        opened_at_ms BIGINT NOT NULL,
        closed_by TEXT,
        closed_at TEXT,
        closed_at_ms BIGINT,
        note TEXT NOT NULL DEFAULT ''
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_shifts_open_branch
        ON cash_shifts(branch_id)
        WHERE status = 'open';

      CREATE TABLE IF NOT EXISTS cash_shift_movements (
        id TEXT PRIMARY KEY,
        shift_id TEXT NOT NULL REFERENCES cash_shifts(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('pay_in', 'pay_out')),
        amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
        reason TEXT NOT NULL DEFAULT '',
        actor_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_kitchen_stations_branch ON kitchen_stations(branch_id, active, display_order);
      CREATE INDEX IF NOT EXISTS idx_order_kds_items_station ON order_kds_items(station_id, status);
      CREATE INDEX IF NOT EXISTS idx_branch_stock_limits_restore ON branch_stock_limits(auto_restore_at_ms) WHERE auto_restore_at_ms IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_cash_shifts_branch ON cash_shifts(branch_id, opened_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_cash_shift_movements_shift ON cash_shift_movements(shift_id, created_at_ms DESC);
    `,
  },
  {
    version: '022',
    name: 'branch_tables_qr_and_quality_incidents',
    sql: `
      CREATE TABLE IF NOT EXISTS branch_tables (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        table_number TEXT NOT NULL,
        zone_name TEXT NOT NULL DEFAULT 'Основной зал',
        seats INTEGER NOT NULL DEFAULT 4 CHECK (seats >= 1 AND seats <= 60),
        qr_token TEXT NOT NULL UNIQUE,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_branch_tables_branch_num
        ON branch_tables(branch_id, UPPER(table_number));

      CREATE TABLE IF NOT EXISTS table_service_calls (
        id TEXT PRIMARY KEY,
        table_id TEXT NOT NULL REFERENCES branch_tables(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        table_number TEXT NOT NULL,
        zone_name TEXT NOT NULL DEFAULT '',
        call_type TEXT NOT NULL CHECK (call_type IN ('waiter', 'bill', 'cutlery', 'assistance')),
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
        note TEXT NOT NULL DEFAULT '',
        handled_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        resolved_at TEXT,
        resolved_at_ms BIGINT
      );

      CREATE TABLE IF NOT EXISTS quality_incidents (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
        order_number TEXT NOT NULL DEFAULT '',
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        customer_name TEXT NOT NULL DEFAULT '',
        customer_phone TEXT NOT NULL DEFAULT '',
        review_id TEXT REFERENCES guest_reviews(id) ON DELETE SET NULL,
        rating INTEGER CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
        category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('missing_item', 'cold_food', 'late_delivery', 'wrong_item', 'packaging', 'service', 'other')),
        severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'dismissed')),
        summary TEXT NOT NULL DEFAULT '',
        resolution_note TEXT NOT NULL DEFAULT '',
        compensation_type TEXT CHECK (compensation_type IS NULL OR compensation_type IN ('bonus', 'promo_code')),
        compensation_amount NUMERIC(12, 2),
        compensation_code TEXT,
        compensated_by TEXT,
        compensated_at TEXT,
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        resolved_at TEXT,
        resolved_at_ms BIGINT
      );

      CREATE INDEX IF NOT EXISTS idx_branch_tables_branch ON branch_tables(branch_id, active, zone_name);
      CREATE INDEX IF NOT EXISTS idx_table_calls_branch_status ON table_service_calls(branch_id, status, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_table_calls_table_status ON table_service_calls(table_id, status, call_type);
      CREATE INDEX IF NOT EXISTS idx_quality_incidents_branch_status ON quality_incidents(branch_id, status, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_quality_incidents_review ON quality_incidents(review_id) WHERE review_id IS NOT NULL;
    `,
  },
  {
    version: '023',
    name: 'inventory_warehouse_and_recipes',
    sql: `
      CREATE TABLE IF NOT EXISTS inventory_ingredients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sku TEXT NOT NULL DEFAULT '',
        unit TEXT NOT NULL CHECK (unit IN ('kg', 'g', 'l', 'ml', 'pcs')),
        cost_per_unit NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (cost_per_unit >= 0),
        min_stock_qty NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (min_stock_qty >= 0),
        supplier_name TEXT NOT NULL DEFAULT '',
        category_name TEXT NOT NULL DEFAULT 'Сырьё',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_ingredients_name
        ON inventory_ingredients(UPPER(name));

      CREATE TABLE IF NOT EXISTS branch_ingredient_stock (
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        ingredient_id TEXT NOT NULL REFERENCES inventory_ingredients(id) ON DELETE CASCADE,
        qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        min_qty NUMERIC(12, 3),
        updated_at TEXT NOT NULL,
        updated_by TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (branch_id, ingredient_id)
      );

      CREATE TABLE IF NOT EXISTS product_recipe_items (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        ingredient_id TEXT NOT NULL REFERENCES inventory_ingredients(id) ON DELETE RESTRICT,
        qty NUMERIC(12, 4) NOT NULL CHECK (qty > 0),
        loss_percent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (loss_percent >= 0 AND loss_percent <= 90),
        UNIQUE (product_id, ingredient_id)
      );

      CREATE TABLE IF NOT EXISTS inventory_movements (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        ingredient_id TEXT NOT NULL REFERENCES inventory_ingredients(id) ON DELETE CASCADE,
        movement_type TEXT NOT NULL CHECK (movement_type IN ('receipt', 'write_off', 'audit_adjust', 'order_deduct', 'order_restore')),
        qty_delta NUMERIC(14, 3) NOT NULL,
        balance_after NUMERIC(14, 3) NOT NULL,
        unit_cost NUMERIC(12, 4) NOT NULL DEFAULT 0,
        total_cost NUMERIC(14, 2) NOT NULL DEFAULT 0,
        order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
        order_number TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        actor_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_inv_mov_order_ing_type
        ON inventory_movements(order_id, ingredient_id, movement_type)
        WHERE order_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_branch_ing_stock_branch ON branch_ingredient_stock(branch_id);
      CREATE INDEX IF NOT EXISTS idx_recipe_items_product ON product_recipe_items(product_id);
      CREATE INDEX IF NOT EXISTS idx_recipe_items_ingredient ON product_recipe_items(ingredient_id);
      CREATE INDEX IF NOT EXISTS idx_inv_movements_branch_time ON inventory_movements(branch_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_inv_movements_order ON inventory_movements(order_id) WHERE order_id IS NOT NULL;
    `,
  },
  {
    version: '024',
    name: 'table_reservations',
    sql: `
      CREATE TABLE IF NOT EXISTS table_reservations (
        id TEXT PRIMARY KEY,
        confirmation_code TEXT NOT NULL UNIQUE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        table_id TEXT REFERENCES branch_tables(id) ON DELETE SET NULL,
        table_number TEXT NOT NULL DEFAULT '',
        zone_name TEXT NOT NULL DEFAULT '',
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        guest_name TEXT NOT NULL,
        guest_phone TEXT NOT NULL,
        party_size INTEGER NOT NULL CHECK (party_size >= 1 AND party_size <= 40),
        reservation_date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        duration_minutes INTEGER NOT NULL DEFAULT 120 CHECK (duration_minutes >= 30 AND duration_minutes <= 360),
        start_at_ms BIGINT NOT NULL,
        end_at_ms BIGINT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'seated', 'completed', 'cancelled', 'no_show')),
        source TEXT NOT NULL DEFAULT 'storefront' CHECK (source IN ('storefront', 'admin', 'phone')),
        comment TEXT NOT NULL DEFAULT '',
        staff_note TEXT NOT NULL DEFAULT '',
        handled_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_reservations_branch_date ON table_reservations(branch_id, reservation_date, start_at_ms);
      CREATE INDEX IF NOT EXISTS idx_reservations_table_window ON table_reservations(table_id, start_at_ms, end_at_ms) WHERE table_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_reservations_code ON table_reservations(confirmation_code);
    `,
  },
  {
    version: '025',
    name: 'cms_redirects_shared_blocks_menus',
    sql: `
      CREATE TABLE IF NOT EXISTS cms_redirects (
        id TEXT PRIMARY KEY,
        from_path TEXT NOT NULL UNIQUE,
        to_path TEXT NOT NULL,
        status_code INTEGER NOT NULL DEFAULT 301 CHECK (status_code IN (301, 302)),
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        hits_count INTEGER NOT NULL DEFAULT 0 CHECK (hits_count >= 0),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_cms_redirects_from ON cms_redirects(from_path) WHERE enabled = TRUE;

      CREATE TABLE IF NOT EXISTS cms_shared_blocks (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'info' CHECK (category IN ('promo', 'legal', 'info', 'delivery', 'contact')),
        blocks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cms_navigation_menus (
        slot TEXT PRIMARY KEY CHECK (slot IN ('desktop', 'mobile', 'footer')),
        title TEXT NOT NULL,
        items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: '026',
    name: 'catalog_lifecycle_hard_block_attributes',
    sql: `
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'published'
          CHECK (lifecycle_status IN ('draft', 'published', 'unpublished', 'archived'));
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS hard_block BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS hard_block_reason TEXT NOT NULL DEFAULT '';
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS stop_until TEXT;
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS attributes_json JSONB NOT NULL DEFAULT '[]'::jsonb;
      CREATE INDEX IF NOT EXISTS idx_products_lifecycle ON products(lifecycle_status);
    `,
  },
  {
    version: '027',
    name: 'order_workflow_policies',
    sql: `
      CREATE TABLE IF NOT EXISTS order_workflow_policies (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL DEFAULT 'global',
        require_cancel_reason BOOLEAN NOT NULL DEFAULT TRUE,
        allow_backward_transitions BOOLEAN NOT NULL DEFAULT FALSE,
        auto_accept_paid_orders BOOLEAN NOT NULL DEFAULT FALSE,
        allowed_transitions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_by TEXT NOT NULL DEFAULT 'system',
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: '028',
    name: 'ai_gateway_runs_and_prompts',
    sql: `
      CREATE TABLE IF NOT EXISTS ai_gateway_runs (
        id TEXT PRIMARY KEY,
        task_type TEXT NOT NULL,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('product', 'page', 'promotion', 'global')),
        entity_id TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt_summary TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'applied', 'undone', 'rejected')),
        patch_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        previous_snapshot_json JSONB,
        actor_name TEXT NOT NULL DEFAULT 'Администратор',
        created_at TEXT NOT NULL,
        applied_at TEXT,
        undone_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_ai_gateway_runs_created ON ai_gateway_runs(created_at DESC);

      CREATE TABLE IF NOT EXISTS ai_prompt_templates (
        id TEXT PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        system_prompt TEXT NOT NULL,
        model_default TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: '029',
    name: 'design_studio_draft_live_and_presets',
    sql: `
      CREATE TABLE IF NOT EXISTS design_studio_state (
        id TEXT PRIMARY KEY,
        draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        live_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        draft_revision INTEGER NOT NULL DEFAULT 1,
        live_revision INTEGER NOT NULL DEFAULT 1,
        undo_stack_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_by TEXT NOT NULL DEFAULT 'system',
        updated_at TEXT NOT NULL,
        published_at TEXT
      );

      CREATE TABLE IF NOT EXISTS design_presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        included_groups_json JSONB NOT NULL DEFAULT '["colors","typography","geometry","composition"]'::jsonb,
        payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        is_system BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: '030',
    name: 'jsx_templates_library',
    sql: `
      CREATE TABLE IF NOT EXISTS jsx_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        component_type TEXT NOT NULL,
        origin TEXT NOT NULL DEFAULT 'custom' CHECK (origin IN ('system', 'custom')),
        version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
        source_code TEXT NOT NULL,
        props_schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jsx_templates_type ON jsx_templates(category, component_type);
    `,
  },
  {
    version: '031',
    name: 'external_api_keys',
    sql: `
      CREATE TABLE IF NOT EXISTS external_api_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        key_hash_sha256 TEXT NOT NULL UNIQUE,
        scopes_json JSONB NOT NULL DEFAULT '["catalog:read","orders:read"]'::jsonb,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        last_used_at TEXT,
        created_by TEXT NOT NULL DEFAULT 'Администратор',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_external_api_keys_hash ON external_api_keys(key_hash_sha256) WHERE enabled = TRUE;
    `,
  },
  {
    version: '032',
    name: 'jsx_templates_ide_full',
    sql: `
      ALTER TABLE jsx_templates ALTER COLUMN source_code DROP NOT NULL;
      ALTER TABLE jsx_templates
        ADD COLUMN IF NOT EXISTS slug TEXT,
        ADD COLUMN IF NOT EXISTS file_name TEXT,
        ADD COLUMN IF NOT EXISTS description TEXT,
        ADD COLUMN IF NOT EXISTS page_url TEXT,
        ADD COLUMN IF NOT EXISTS seo_title TEXT,
        ADD COLUMN IF NOT EXISTS seo_description TEXT,
        ADD COLUMN IF NOT EXISTS draft_jsx TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS draft_css TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS draft_updated_at TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS published_jsx TEXT,
        ADD COLUMN IF NOT EXISTS published_css TEXT,
        ADD COLUMN IF NOT EXISTS published_ir_json TEXT,
        ADD COLUMN IF NOT EXISTS published_compiled_css TEXT,
        ADD COLUMN IF NOT EXISTS published_at TEXT,
        ADD COLUMN IF NOT EXISTS original_jsx TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS original_css TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS dependencies_json TEXT NOT NULL DEFAULT '[]',
        ADD COLUMN IF NOT EXISTS last_validation_json TEXT,
        ADD COLUMN IF NOT EXISTS is_customized INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS created_at TEXT NOT NULL DEFAULT '';

      DELETE FROM jsx_templates WHERE origin = 'system' AND slug IS NULL;
      UPDATE jsx_templates
      SET slug = COALESCE(slug, regexp_replace(lower(id), '[^a-z0-9_]+', '_', 'g')),
          file_name = COALESCE(file_name, concat(regexp_replace(initcap(id), '[^A-Za-z0-9]+', '', 'g'), '.tsx')),
          draft_jsx = CASE WHEN draft_jsx = '' AND source_code IS NOT NULL THEN source_code ELSE draft_jsx END,
          original_jsx = CASE WHEN original_jsx = '' AND source_code IS NOT NULL THEN source_code ELSE original_jsx END,
          draft_updated_at = CASE WHEN draft_updated_at = '' THEN updated_at ELSE draft_updated_at END,
          created_at = CASE WHEN created_at = '' THEN updated_at ELSE created_at END
      WHERE slug IS NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_jsx_templates_slug ON jsx_templates(slug) WHERE slug IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_jsx_templates_file_name ON jsx_templates(file_name) WHERE file_name IS NOT NULL;

      CREATE TABLE IF NOT EXISTS jsx_template_revisions (
        id TEXT PRIMARY KEY,
        template_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        published_jsx TEXT NOT NULL,
        published_css TEXT NOT NULL DEFAULT '',
        published_ir_json TEXT NOT NULL,
        published_compiled_css TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_at_ms BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jsx_template_revs_tpl ON jsx_template_revisions(template_id, version DESC);
    `,
  },
  {
    version: '033',
    name: 'remove_inventory_and_presets',
    sql: `
      DROP TABLE IF EXISTS dish_recipe_items CASCADE;
      DROP TABLE IF EXISTS dish_recipes CASCADE;
      DROP TABLE IF EXISTS inventory_movements CASCADE;
      DROP TABLE IF EXISTS branch_inventory CASCADE;
      DROP TABLE IF EXISTS inventory_ingredients CASCADE;
      DROP TABLE IF EXISTS design_presets CASCADE;
      DELETE FROM app_settings WHERE key = 'storefront_presets';
    `,
  },
  {
    version: '034',
    name: 'jsx_custom_categories',
    sql: `
      CREATE TABLE IF NOT EXISTS jsx_custom_categories (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 100,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: '035',
    name: 'remove_jsx_templates',
    sql: `
      DROP TABLE IF EXISTS jsx_template_revisions CASCADE;
      DROP TABLE IF EXISTS jsx_custom_categories CASCADE;
      DROP TABLE IF EXISTS jsx_templates CASCADE;
    `,
  },
  {
    version: '036',
    name: 'system_updater_settings',
    sql: `
      INSERT INTO app_settings (key, value_json, updated_at)
      VALUES (
        'system_updater_config',
        '{"repoUrl":"https://github.com/john-mavlonov/restavo","autoCheck":true,"intervalMin":10,"githubToken":""}',
        NOW()
      )
      ON CONFLICT (key) DO NOTHING;
    `,
  },
  {
    version: '037',
    name: 'updater_repo_restavo_site',
    sql: `
      UPDATE app_settings
      SET value_json = REPLACE(value_json, 'https://github.com/john-mavlonov/restavo', 'https://github.com/john-mavlonov/Restavo_site'),
          updated_at = NOW()
      WHERE key = 'system_updater_config'
        AND value_json LIKE '%https://github.com/john-mavlonov/restavo"%';
    `,
  },
  {
    version: '038',
    name: 'remove_saas_license_sso',
    sql: `
      DROP TABLE IF EXISTS license_mode_history CASCADE;
      DROP TABLE IF EXISTS license_leases CASCADE;
      DROP TABLE IF EXISTS sso_trusted_keys CASCADE;
      DROP TABLE IF EXISTS instance_identity CASCADE;
      DELETE FROM app_settings WHERE key = 'license_state';
    `,
  },
];

const MIGRATION_LOCK_KEY = 724819201;

export function computeMigrationChecksum(sql: string): string {
  const normalized = sql.replace(/\r\n/g, '\n').trim();
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

export async function runMigrations(
  db: PgDatabase,
  migrations: readonly PgMigrationDefinition[] = PG_MIGRATIONS,
): Promise<{ appliedNow: string[]; totalApplied: number }> {
  await db.queryOne('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
  try {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        checksum_sha256 TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRes = await db.query<{
      version: string;
      name: string;
      checksum_sha256: string;
    }>('SELECT version, name, checksum_sha256 FROM schema_migrations ORDER BY version ASC');

    const appliedMap = new Map(appliedRes.rows.map((r) => [r.version, r]));
    const appliedNow: string[] = [];

    for (const mig of migrations) {
      const expectedChecksum = computeMigrationChecksum(mig.sql);
      const existing = appliedMap.get(mig.version);
      if (existing) {
        if (existing.checksum_sha256 !== expectedChecksum) {
          throw new Error(
            `MIGRATION_CHECKSUM_MISMATCH: Контрольная сумма миграции ${mig.version} (${mig.name}) не совпадает с применённой в БД. Ожидалось ${expectedChecksum.slice(0, 12)}, в БД ${existing.checksum_sha256.slice(0, 12)}.`,
          );
        }
        continue;
      }

      await db.transaction(async (tx) => {
        await tx.exec(mig.sql);
        await tx.query(
          `INSERT INTO schema_migrations (version, name, checksum_sha256)
           VALUES ($1, $2, $3)`,
          [mig.version, mig.name, expectedChecksum],
        );
      });
      appliedNow.push(mig.version);
    }

    return {
      appliedNow,
      totalApplied: appliedMap.size + appliedNow.length,
    };
  } finally {
    await db.queryOne('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => null);
  }
}

export async function listAppliedMigrations(db: PgDatabase): Promise<AppliedMigrationRecord[]> {
  const res = await db.query<{
    version: string;
    name: string;
    checksum_sha256: string;
    applied_at: string | Date;
  }>('SELECT version, name, checksum_sha256, applied_at FROM schema_migrations ORDER BY version ASC');

  return res.rows.map((r) => ({
    version: String(r.version),
    name: String(r.name),
    checksumSha256: String(r.checksum_sha256),
    appliedAt: r.applied_at instanceof Date ? r.applied_at.toISOString() : String(r.applied_at),
  }));
}

export async function verifyDatabaseIntegrity(db: PgDatabase): Promise<DatabaseIntegrityReport> {
  const engineVersion = await db.getServerVersion();
  const applied = await listAppliedMigrations(db);
  const checks: IntegrityCheckItem[] = [];

  // 1. Verify schema migrations checksums
  const checksumMismatches: string[] = [];
  for (const mig of PG_MIGRATIONS) {
    const row = applied.find((a) => a.version === mig.version);
    if (!row) {
      checksumMismatches.push(`${mig.version} (отсутствует)`);
    } else if (row.checksumSha256 !== computeMigrationChecksum(mig.sql)) {
      checksumMismatches.push(`${mig.version} (изменена контрольная сумма)`);
    }
  }
  checks.push({
    id: 'migrations_checksums',
    label: 'Контрольные суммы версионированных SQL-миграций',
    passed: checksumMismatches.length === 0,
    details:
      checksumMismatches.length === 0
        ? `Применено миграций: ${applied.length}, все SHA-256 совпадают.`
        : `Обнаружены расхождения: ${checksumMismatches.join(', ')}`,
  });

  // 2. Count all 22 domain tables
  const tableCounts: Record<string, number> = {};
  for (const table of DOMAIN_TABLE_NAMES) {
    const row = await db.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM ${table}`);
    tableCounts[table] = Number(row?.cnt ?? 0);
  }

  // 3. Foreign key / orphan checks
  const orphanProducts = Number(
    (
      await db.queryOne<{ cnt: string | number }>(
        'SELECT COUNT(*) AS cnt FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE c.id IS NULL',
      )
    )?.cnt ?? 0,
  );
  const orphanOrders = Number(
    (
      await db.queryOne<{ cnt: string | number }>(
        'SELECT COUNT(*) AS cnt FROM orders o LEFT JOIN branches b ON b.id = o.branch_id WHERE b.id IS NULL',
      )
    )?.cnt ?? 0,
  );
  const orphanPayments = Number(
    (
      await db.queryOne<{ cnt: string | number }>(
        'SELECT COUNT(*) AS cnt FROM payments p LEFT JOIN orders o ON o.id = p.order_id WHERE o.id IS NULL',
      )
    )?.cnt ?? 0,
  );
  const orphanBonus = Number(
    (
      await db.queryOne<{ cnt: string | number }>(
        'SELECT COUNT(*) AS cnt FROM bonus_transactions bt LEFT JOIN customers c ON c.id = bt.customer_id WHERE c.id IS NULL',
      )
    )?.cnt ?? 0,
  );
  const totalOrphans = orphanProducts + orphanOrders + orphanPayments + orphanBonus;
  checks.push({
    id: 'referential_integrity',
    label: 'Ссылочная целостность (FOREIGN KEY)',
    passed: totalOrphans === 0,
    details:
      totalOrphans === 0
        ? 'Нарушений связей между каталогом, заказами, оплатами и бонусами не обнаружено.'
        : `Найдены осиротевшие записи: товары=${orphanProducts}, заказы=${orphanOrders}, платежи=${orphanPayments}, бонусы=${orphanBonus}.`,
  });

  // 4. Financial & balance domain invariants
  const negativeBalances = Number(
    (await db.queryOne<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM customers WHERE bonus_balance < 0'))
      ?.cnt ?? 0,
  );
  const negativeOrders = Number(
    (
      await db.queryOne<{ cnt: string | number }>(
        'SELECT COUNT(*) AS cnt FROM orders WHERE total < 0 OR subtotal < 0 OR bonus_spent < 0',
      )
    )?.cnt ?? 0,
  );
  const negativePrices = Number(
    (await db.queryOne<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM products WHERE price < 0'))?.cnt ?? 0,
  );
  const invariantViolations = negativeBalances + negativeOrders + negativePrices;
  checks.push({
    id: 'financial_invariants',
    label: 'Финансовые инварианты и неотрицательные балансы',
    passed: invariantViolations === 0,
    details:
      invariantViolations === 0
        ? 'Все цены, суммы заказов и бонусные балансы соответствуют CHECK-ограничениям.'
        : `Обнаружены нарушения: отрицательные балансы=${negativeBalances}, заказы=${negativeOrders}, цены=${negativePrices}.`,
  });

  // 5. Financial totals summary
  const orderAgg = await db.queryOne<{
    cnt: string | number;
    total_sum: string | number;
    bonus_sum: string | number;
  }>(
    'SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS total_sum, COALESCE(SUM(bonus_spent), 0) AS bonus_sum FROM orders',
  );
  const customerAgg = await db.queryOne<{
    cnt: string | number;
    balance_sum: string | number;
  }>('SELECT COUNT(*) AS cnt, COALESCE(SUM(bonus_balance), 0) AS balance_sum FROM customers');
  const paymentAgg = await db.queryOne<{
    cnt: string | number;
    amount_sum: string | number;
  }>('SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS amount_sum FROM payments');

  checks.push({
    id: 'core_seed_presence',
    label: 'Наличие базового каталога и филиалов',
    passed: tableCounts.branches > 0 && tableCounts.products > 0 && tableCounts.categories > 0,
    details: `Филиалов: ${tableCounts.branches}, категорий: ${tableCounts.categories}, блюд: ${tableCounts.products}.`,
  });

  return {
    ok: checks.every((c) => c.passed),
    checkedAt: new Date().toISOString(),
    engineVersion,
    mode: db.mode,
    appliedMigrationsCount: applied.length,
    checks,
    tableCounts,
    financialTotals: {
      ordersCount: Number(orderAgg?.cnt ?? 0),
      ordersTotalSum: Number(orderAgg?.total_sum ?? 0),
      ordersBonusSpentSum: Number(orderAgg?.bonus_sum ?? 0),
      customersCount: Number(customerAgg?.cnt ?? 0),
      customersBonusBalanceSum: Number(customerAgg?.balance_sum ?? 0),
      paymentsCount: Number(paymentAgg?.cnt ?? 0),
      paymentsAmountSum: Number(paymentAgg?.amount_sum ?? 0),
    },
  };
}
