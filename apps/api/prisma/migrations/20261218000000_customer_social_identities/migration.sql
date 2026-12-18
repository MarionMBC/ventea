-- TASK-050: inicio de sesión con Google / Apple. Aditiva: un enum y dos tablas nuevas
-- (identidades vinculadas y nonces ya usados, para que un ID token entre una sola vez).
-- Rollback: DROP TABLE "social_nonces"; DROP TABLE "customer_identities"; DROP TYPE "SocialProvider";
-- (las cuentas creadas solo con Google/Apple quedan sin contraseña: no podrán entrar).

-- CreateEnum
CREATE TYPE "SocialProvider" AS ENUM ('google', 'apple');

-- CreateTable
CREATE TABLE "customer_identities" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "provider" "SocialProvider" NOT NULL,
    "subject" TEXT NOT NULL,
    "email" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_nonces" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" "SocialProvider" NOT NULL,
    "nonceHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "social_nonces_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_identities_customerId_idx" ON "customer_identities"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_identities_tenantId_provider_subject_key" ON "customer_identities"("tenantId", "provider", "subject");

-- CreateIndex
CREATE INDEX "social_nonces_tenantId_expiresAt_idx" ON "social_nonces"("tenantId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "social_nonces_tenantId_provider_nonceHash_key" ON "social_nonces"("tenantId", "provider", "nonceHash");

-- AddForeignKey
ALTER TABLE "customer_identities" ADD CONSTRAINT "customer_identities_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_identities" ADD CONSTRAINT "customer_identities_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_nonces" ADD CONSTRAINT "social_nonces_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
