ALTER TABLE "invitations"
ADD COLUMN "verification_token_hash" TEXT,
ADD COLUMN "verification_session_id" UUID,
ADD COLUMN "verification_expires_at" TIMESTAMPTZ(3);
