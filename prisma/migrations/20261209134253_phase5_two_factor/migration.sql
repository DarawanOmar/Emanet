-- AlterTable
ALTER TABLE `User` ADD COLUMN `recoveryCodes` JSON NULL,
    ADD COLUMN `totpEnabledAt` DATETIME(3) NULL,
    ADD COLUMN `totpLastStep` INTEGER NULL,
    ADD COLUMN `totpSecretEnc` TEXT NULL;
