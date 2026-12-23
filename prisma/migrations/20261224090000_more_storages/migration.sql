-- A policy can keep every backup in more than one storage: one Artifact per storage.

-- CreateTable
CREATE TABLE `PolicyStorage` (
    `policyId` VARCHAR(191) NOT NULL,
    `storageId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,

    INDEX `PolicyStorage_storageId_idx`(`storageId`),
    PRIMARY KEY (`policyId`, `storageId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable
ALTER TABLE `Job` ADD COLUMN `storageIds` JSON NULL,
    MODIFY `kind` ENUM('BACKUP', 'RESTORE', 'COPY') NOT NULL;

-- AlterTable
ALTER TABLE `Notification` MODIFY `kind` ENUM('BACKUP_FAILED', 'BACKUP_SUCCEEDED', 'BACKUP_OVERDUE', 'RESTORE_FAILED', 'RESTORE_SUCCEEDED', 'AGENT_OFFLINE', 'AGENT_ONLINE', 'STORAGE_ERROR', 'COPY_FAILED', 'WORKER_DOWN', 'WORKER_UP') NOT NULL;

-- CreateIndex (before the old one goes: the foreign key on jobId needs an index at all times)
CREATE UNIQUE INDEX `Artifact_jobId_storageId_key` ON `Artifact`(`jobId`, `storageId`);

-- DropIndex
DROP INDEX `Artifact_jobId_key` ON `Artifact`;

-- AddForeignKey
ALTER TABLE `PolicyStorage` ADD CONSTRAINT `PolicyStorage_policyId_fkey` FOREIGN KEY (`policyId`) REFERENCES `BackupPolicy`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PolicyStorage` ADD CONSTRAINT `PolicyStorage_storageId_fkey` FOREIGN KEY (`storageId`) REFERENCES `StorageConnection`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
