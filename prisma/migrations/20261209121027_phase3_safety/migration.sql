-- AlterTable
ALTER TABLE `Artifact` ADD COLUMN `checkedAt` DATETIME(3) NULL,
    MODIFY `status` ENUM('UPLOADING', 'VERIFIED', 'MISMATCH', 'MISSING', 'DELETED') NOT NULL DEFAULT 'UPLOADING';

-- CreateTable
CREATE TABLE `Notification` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `kind` ENUM('BACKUP_FAILED', 'BACKUP_SUCCEEDED', 'AGENT_OFFLINE', 'AGENT_ONLINE', 'STORAGE_ERROR') NOT NULL,
    `status` ENUM('PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `data` JSON NOT NULL,
    `dedupeKey` VARCHAR(191) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextTryAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastError` TEXT NULL,
    `sentAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Notification_status_nextTryAt_idx`(`status`, `nextTryAt`),
    INDEX `Notification_dedupeKey_createdAt_idx`(`dedupeKey`, `createdAt`),
    INDEX `Notification_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Artifact_status_checkedAt_idx` ON `Artifact`(`status`, `checkedAt`);
