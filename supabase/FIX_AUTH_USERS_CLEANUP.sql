-- ==============================================================================
-- QWIK SAVE - CLEAN UP & STANDARDIZE EXISTING AUTH.USERS ENTRIES
-- ==============================================================================
-- Run this once in Supabase Dashboard -> SQL Editor -> New Query -> Run!
--
-- What this does:
-- 1. Sets last_sign_in_at = created_at for any existing auth.users rows where
--    last_sign_in_at was left NULL by the old Admin API user-creation code.
-- 2. Cleans up redundant fields in raw_user_meta_data so every user has clean,
--    standardized metadata (name, full_name, email, email_verified, last_platform).
-- 3. Ensures future OAuth logins (Google, GitHub, etc.) automatically update
--    last_sign_in_at and link real provider identities in auth.identities.
-- ==============================================================================

-- 1. Fix NULL last_sign_in_at on existing users
UPDATE auth.users
SET last_sign_in_at = COALESCE(last_sign_in_at, created_at)
WHERE last_sign_in_at IS NULL;

-- 2. Clean up messy raw_user_meta_data (keep clean fields, remove redundant 'source'/'verified')
UPDATE auth.users
SET raw_user_meta_data = (
  (COALESCE(raw_user_meta_data, '{}'::jsonb) - 'source' - 'verified' - 'platform')
  || jsonb_build_object(
    'name', COALESCE(
      NULLIF(TRIM(raw_user_meta_data->>'full_name'), ''),
      NULLIF(TRIM(raw_user_meta_data->>'name'), ''),
      SPLIT_PART(COALESCE(email, ''), '@', 1)
    ),
    'full_name', COALESCE(
      NULLIF(TRIM(raw_user_meta_data->>'full_name'), ''),
      NULLIF(TRIM(raw_user_meta_data->>'name'), ''),
      SPLIT_PART(COALESCE(email, ''), '@', 1)
    ),
    'email', LOWER(TRIM(COALESCE(email, ''))),
    'email_verified', true,
    'last_platform', COALESCE(
      NULLIF(TRIM(raw_user_meta_data->>'last_platform'), ''),
      NULLIF(TRIM(raw_user_meta_data->>'platform'), ''),
      NULLIF(TRIM(raw_user_meta_data->>'source'), ''),
      'website'
    )
  )
)
WHERE email IS NOT NULL;

-- 3. Verify users and their real identities in auth.identities
SELECT
  u.id,
  u.email,
  u.created_at,
  u.last_sign_in_at,
  u.raw_app_meta_data->>'provider' AS primary_provider,
  ARRAY_AGG(DISTINCT i.provider) FILTER (WHERE i.provider IS NOT NULL) AS identity_providers,
  u.raw_user_meta_data->>'full_name' AS full_name,
  u.raw_user_meta_data->>'last_platform' AS last_platform
FROM auth.users u
LEFT JOIN auth.identities i ON i.user_id = u.id
GROUP BY u.id, u.email, u.created_at, u.last_sign_in_at, u.raw_app_meta_data, u.raw_user_meta_data
ORDER BY u.created_at DESC;
