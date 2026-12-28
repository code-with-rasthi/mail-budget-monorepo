-- CreateTable
CREATE TABLE "reader_sign_in_links" (
    "id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "return_path" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "reader_sign_in_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reader_sessions" (
    "id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reader_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reader_sign_in_links_token_hash_key" ON "reader_sign_in_links"("token_hash");

-- CreateIndex
CREATE INDEX "reader_sign_in_links_subscriber_id_created_at_idx" ON "reader_sign_in_links"("subscriber_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "reader_sessions_token_hash_key" ON "reader_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "reader_sessions_subscriber_id_idx" ON "reader_sessions"("subscriber_id");

-- AddForeignKey
ALTER TABLE "reader_sign_in_links" ADD CONSTRAINT "reader_sign_in_links_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reader_sessions" ADD CONSTRAINT "reader_sessions_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
