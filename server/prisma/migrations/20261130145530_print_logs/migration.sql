-- CreateTable
CREATE TABLE "print_logs" (
    "id" UUID NOT NULL,
    "guest_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "design" TEXT NOT NULL,
    "code" CHAR(10) NOT NULL,
    "superseded" BOOLEAN NOT NULL DEFAULT false,
    "printed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "print_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "print_logs_guest_id_idx" ON "print_logs"("guest_id");

-- AddForeignKey
ALTER TABLE "print_logs" ADD CONSTRAINT "print_logs_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "print_logs" ADD CONSTRAINT "print_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
