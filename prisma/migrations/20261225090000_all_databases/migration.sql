-- AlterTable
ALTER TABLE `Notification` MODIFY `kind` ENUM('BACKUP_FAILED', 'BACKUP_SUCCEEDED', 'BACKUP_OVERDUE', 'RESTORE_FAILED', 'RESTORE_SUCCEEDED', 'AGENT_OFFLINE', 'AGENT_ONLINE', 'STORAGE_ERROR', 'COPY_FAILED', 'WORKER_DOWN', 'WORKER_UP', 'BACKUP_SIZE', 'DISK_LOW', 'WEEKLY_SUMMARY', 'DATABASE_GONE') NOT NULL;

-- AlterTable
ALTER TABLE `BackupPolicy` ADD COLUMN `allDatabases` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `dbExcludes` JSON NULL;

-- AlterTable: names of databases differ by upper and lower case, hence utf8mb4_bin
ALTER TABLE `Job` MODIFY `kind` ENUM('BACKUP', 'RESTORE', 'COPY', 'LIST') NOT NULL,
    ADD COLUMN `batchStatus` ENUM('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED') NULL,
    ADD COLUMN `database` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    ADD COLUMN `parentId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `Artifact` ADD COLUMN `database` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL;

-- CreateTable
CREATE TABLE `PolicyDatabase` (
    `id` VARCHAR(191) NOT NULL,
    `policyId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `lastSeenAt` DATETIME(3) NOT NULL,
    `missingSince` DATETIME(3) NULL,
    `cleanHoldAt` DATETIME(3) NULL,
    `cleanHoldJobId` VARCHAR(191) NULL,
    `nextTestAt` DATETIME(3) NULL,
    `lastTestedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `PolicyDatabase_policyId_name_key`(`policyId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Job_parentId_idx` ON `Job`(`parentId`);

-- CreateIndex
CREATE INDEX `Artifact_policyId_database_createdAt_idx` ON `Artifact`(`policyId`, `database`, `createdAt`);

-- AddForeignKey
ALTER TABLE `PolicyDatabase` ADD CONSTRAINT `PolicyDatabase_policyId_fkey` FOREIGN KEY (`policyId`) REFERENCES `BackupPolicy`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Job` ADD CONSTRAINT `Job_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `Job`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
