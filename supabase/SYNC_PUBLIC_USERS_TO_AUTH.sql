-- ==============================================================================
-- QWIK SAVE - BACKFILL ALL EXISTING public.users INTO auth.users & auth.identities
-- ==============================================================================
-- Run this once in Supabase Dashboard -> SQL Editor -> New Query -> Run!
--
-- What this does:
-- 1. Inserts all missing users from public.users (e.g. the 18 existing records)
--    into auth.users with clean metadata, created_at, email_confirmed_at, and
--    last_sign_in_at = COALESCE(last_login_at, created_at).
-- 2. Sets empty string defaults on GoTrue token columns so Dashboard view/delete
--    and future logins never hit "Database error loading user".
-- 3. Creates matching auth.identities rows so the Supabase Dashboard "Providers"
--    column shows google / github / facebook / email accurately.
-- 4. Fixes any existing auth.users row (like nitinverma181920@gmail.com) whose
--    identity was previously saved as 'email' despite raw_app_meta_data='google'.
-- ==============================================================================

-- Step 1: Insert missing users from public.users into auth.users
INSERT INTO auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  last_sign_in_at,
  created_at,
  updated_at,
  confirmation_token,
  recovery_token,
  email_change_token_new,
  email_change,
  email_change_token_current,
  phone_change,
  phone_change_token,
  reauthentication_token,
  is_sso_user,
  raw_app_meta_data,
  raw_user_meta_data,
  is_super_admin
)
SELECT DISTINCT ON (LOWER(TRIM(p.email)))
  gen_random_uuid(),
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  LOWER(TRIM(p.email)),
  '',
  COALESCE(p.created_at, now()),
  COALESCE(p.last_login_at, p.created_at, now()),
  COALESCE(p.created_at, now()),
  COALESCE(p.last_login_at, p.created_at, now()),
  '',
  '',
  '',
  '',
  '',
  '',
  '',
  '',
  false,
  jsonb_build_object(
    'provider',
    CASE
      WHEN LOWER(TRIM(COALESCE(p.provider, ''))) IN ('google', 'github', 'facebook', 'x')
        THEN LOWER(TRIM(p.provider))
      WHEN LOWER(TRIM(COALESCE(p.provider, ''))) = 'twitter'
        THEN 'x'
      ELSE 'email'
    END,
    'providers',
    jsonb_build_array(
      CASE
        WHEN LOWER(TRIM(COALESCE(p.provider, ''))) IN ('google', 'github', 'facebook', 'x')
          THEN LOWER(TRIM(p.provider))
        WHEN LOWER(TRIM(COALESCE(p.provider, ''))) = 'twitter'
          THEN 'x'
        ELSE 'email'
      END
    )
  ),
  jsonb_build_object(
    'name', COALESCE(NULLIF(TRIM(p.name), ''), SPLIT_PART(LOWER(TRIM(p.email)), '@', 1)),
    'full_name', COALESCE(NULLIF(TRIM(p.name), ''), SPLIT_PART(LOWER(TRIM(p.email)), '@', 1)),
    'email', LOWER(TRIM(p.email)),
    'email_verified', true,
    'last_platform', 'website'
  ),
  false
FROM public.users p
WHERE p.email IS NOT NULL
  AND p.email LIKE '%@%'
  AND LOWER(TRIM(p.email)) NOT IN (
    SELECT LOWER(TRIM(email))
    FROM auth.users
    WHERE email IS NOT NULL
  )
ORDER BY LOWER(TRIM(p.email)), p.last_login_at DESC NULLS LAST, p.created_at DESC NULLS LAST;

-- Step 2: Ensure GoTrue token columns on all auth.users rows are non-NULL
UPDATE auth.users
SET
  confirmation_token = COALESCE(confirmation_token, ''),
  recovery_token = COALESCE(recovery_token, ''),
  email_change_token_new = COALESCE(email_change_token_new, ''),
  email_change = COALESCE(email_change, ''),
  email_change_token_current = COALESCE(email_change_token_current, ''),
  phone_change = COALESCE(phone_change, ''),
  phone_change_token = COALESCE(phone_change_token, ''),
  reauthentication_token = COALESCE(reauthentication_token, ''),
  is_sso_user = COALESCE(is_sso_user, false),
  last_sign_in_at = COALESCE(last_sign_in_at, created_at)
WHERE confirmation_token IS NULL
   OR recovery_token IS NULL
   OR email_change_token_new IS NULL
   OR email_change IS NULL
   OR last_sign_in_at IS NULL;

-- Step 3: Fix existing mismatched identities created by the old Admin API workaround
UPDATE auth.identities i
SET
  provider = u.raw_app_meta_data->>'provider',
  last_sign_in_at = COALESCE(i.last_sign_in_at, u.last_sign_in_at, u.created_at)
FROM auth.users u
WHERE i.user_id = u.id
  AND i.provider = 'email'
  AND i.provider_id = u.id::text
  AND u.raw_app_meta_data->>'provider' IN ('google', 'github', 'facebook', 'x', 'twitter')
  AND NOT EXISTS (
    SELECT 1
    FROM auth.identities i2
    WHERE i2.user_id = u.id
      AND i2.provider = u.raw_app_meta_data->>'provider'
  );

-- Step 4: Create auth.identities for newly backfilled users so Providers column displays properly
INSERT INTO auth.identities (
  id,
  provider_id,
  user_id,
  identity_data,
  provider,
  last_sign_in_at,
  created_at,
  updated_at
)
SELECT
  gen_random_uuid(),
  u.id::text,
  u.id,
  jsonb_build_object(
    'sub', u.id::text,
    'email', LOWER(TRIM(u.email)),
    'email_verified', true
  ),
  COALESCE(NULLIF(u.raw_app_meta_data->>'provider', ''), 'email'),
  COALESCE(u.last_sign_in_at, u.created_at, now()),
  COALESCE(u.created_at, now()),
  COALESCE(u.updated_at, now())
FROM auth.users u
WHERE u.email IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM auth.identities i WHERE i.user_id = u.id
  )
ON CONFLICT DO NOTHING;

-- Step 5: Verify counts & providers
SELECT
  (SELECT COUNT(*) FROM public.users) AS total_public_users,
  (SELECT COUNT(*) FROM auth.users) AS total_auth_users,
  (SELECT COUNT(*) FROM auth.identities) AS total_identities;

SELECT
  u.email,
  u.created_at,
  u.last_sign_in_at,
  ARRAY_AGG(DISTINCT i.provider) AS providers,
  u.raw_user_meta_data->>'full_name' AS full_name
FROM auth.users u
LEFT JOIN auth.identities i ON i.user_id = u.id
GROUP BY u.id, u.email, u.created_at, u.last_sign_in_at, u.raw_user_meta_data
ORDER BY u.last_sign_in_at DESC NULLS LAST;
