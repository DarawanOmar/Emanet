-- AlterTable
ALTER TABLE `BackupPolicy` ADD COLUMN `overdueNotifiedAt` DATETIME(3) NULL,
    ADD COLUMN `watchedSince` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- Policies from before are watched since they were made.
UPDATE `BackupPolicy` SET `watchedSince` = `createdAt`;

-- AlterTable
ALTER TABLE `Job` ADD COLUMN `encrypt` BOOLEAN NULL;

-- AlterTable
ALTER TABLE `Notification` MODIFY `kind` ENUM('BACKUP_FAILED', 'BACKUP_SUCCEEDED', 'BACKUP_OVERDUE', 'RESTORE_FAILED', 'RESTORE_SUCCEEDED', 'AGENT_OFFLINE', 'AGENT_ONLINE', 'STORAGE_ERROR', 'WORKER_DOWN', 'WORKER_UP') NOT NULL;
