-- CreateTable
CREATE TABLE "do_not_send" (
    "publication_id" UUID NOT NULL,
    "email_hash" BYTEA NOT NULL,
    "reason" "SubscriberStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "do_not_send_pkey" PRIMARY KEY ("publication_id","email_hash")
);

-- AddForeignKey
ALTER TABLE "do_not_send" ADD CONSTRAINT "do_not_send_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
