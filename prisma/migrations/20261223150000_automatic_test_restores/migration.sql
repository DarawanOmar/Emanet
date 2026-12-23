-- AlterTable
ALTER TABLE `BackupPolicy` ADD COLUMN `lastTestedAt` DATETIME(3) NULL,
    ADD COLUMN `nextTestAt` DATETIME(3) NULL,
    ADD COLUMN `testDbPasswordEnc` TEXT NULL,
    ADD COLUMN `testDbUser` VARCHAR(80) NULL,
    ADD COLUMN `testEvery` ENUM('OFF', 'WEEKLY', 'MONTHLY') NOT NULL DEFAULT 'OFF';
