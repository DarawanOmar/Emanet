-- A policy can keep every backup in two storages: one Artifact per storage.

-- AlterTable
ALTER TABLE `BackupPolicy` ADD COLUMN `secondStorageId` VARCHAR(191) NULL;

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
ALTER TABLE `BackupPolicy` ADD CONSTRAINT `BackupPolicy_secondStorageId_fkey` FOREIGN KEY (`secondStorageId`) REFERENCES `StorageConnection`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
