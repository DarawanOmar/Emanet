-- CreateTable
CREATE TABLE `User` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(191) NOT NULL,
    `sessionVersion` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `User_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Server` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `environment` ENUM('PRODUCTION', 'STAGING', 'DEVELOPMENT', 'OTHER') NOT NULL DEFAULT 'PRODUCTION',
    `notes` TEXT NULL,
    `hostname` VARCHAR(191) NULL,
    `os` VARCHAR(191) NULL,
    `arch` VARCHAR(191) NULL,
    `agentVersion` VARCHAR(191) NULL,
    `ipAddress` VARCHAR(191) NULL,
    `diskFreeBytes` BIGINT NULL,
    `enrolledAt` DATETIME(3) NULL,
    `lastSeenAt` DATETIME(3) NULL,
    `offlineNotifiedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EnrollmentToken` (
    `id` VARCHAR(191) NOT NULL,
    `serverId` VARCHAR(191) NOT NULL,
    `tokenHash` CHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `EnrollmentToken_tokenHash_key`(`tokenHash`),
    INDEX `EnrollmentToken_serverId_idx`(`serverId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AgentCredential` (
    `id` VARCHAR(191) NOT NULL,
    `serverId` VARCHAR(191) NOT NULL,
    `tokenHash` CHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NULL,
    `revokedAt` DATETIME(3) NULL,

    UNIQUE INDEX `AgentCredential_tokenHash_key`(`tokenHash`),
    INDEX `AgentCredential_serverId_idx`(`serverId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StorageConnection` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `provider` ENUM('B2', 'S3', 'R2', 'OTHER') NOT NULL,
    `endpoint` VARCHAR(191) NOT NULL,
    `region` VARCHAR(191) NOT NULL,
    `bucket` VARCHAR(191) NOT NULL,
    `prefix` VARCHAR(191) NOT NULL DEFAULT '',
    `forcePathStyle` BOOLEAN NOT NULL DEFAULT false,
    `accessKeyId` VARCHAR(191) NOT NULL,
    `secretKeyEnc` TEXT NOT NULL,
    `status` ENUM('UNTESTED', 'OK', 'FAILED') NOT NULL DEFAULT 'UNTESTED',
    `lastCheckedAt` DATETIME(3) NULL,
    `lastError` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BackupPolicy` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `serverId` VARCHAR(191) NOT NULL,
    `storageId` VARCHAR(191) NOT NULL,
    `sourceType` ENUM('MYSQL', 'DIRECTORY') NOT NULL,
    `dbHost` VARCHAR(191) NULL,
    `dbPort` INTEGER NULL,
    `dbUser` VARCHAR(191) NULL,
    `dbPasswordEnc` TEXT NULL,
    `dbName` VARCHAR(191) NULL,
    `sourcePath` VARCHAR(1024) NULL,
    `excludes` JSON NULL,
    `frequency` ENUM('DAILY', 'WEEKLY', 'MONTHLY', 'CUSTOM') NOT NULL DEFAULT 'DAILY',
    `scheduleTime` VARCHAR(191) NOT NULL DEFAULT '02:00',
    `weekday` INTEGER NULL,
    `monthDay` INTEGER NULL,
    `cron` VARCHAR(191) NOT NULL,
    `timezone` VARCHAR(191) NOT NULL,
    `compressionLevel` INTEGER NOT NULL DEFAULT 6,
    `encrypt` BOOLEAN NOT NULL DEFAULT true,
    `passphraseEnc` TEXT NULL,
    `retentionMode` ENUM('DAYS', 'COUNT', 'LATEST') NOT NULL DEFAULT 'DAYS',
    `retentionValue` INTEGER NOT NULL DEFAULT 30,
    `autoClean` BOOLEAN NOT NULL DEFAULT false,
    `paused` BOOLEAN NOT NULL DEFAULT false,
    `nextRunAt` DATETIME(3) NULL,
    `lastRunAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `BackupPolicy_paused_nextRunAt_idx`(`paused`, `nextRunAt`),
    INDEX `BackupPolicy_serverId_idx`(`serverId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Job` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('BACKUP', 'RESTORE') NOT NULL,
    `trigger` ENUM('SCHEDULE', 'MANUAL', 'RETRY') NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED') NOT NULL DEFAULT 'QUEUED',
    `stage` ENUM('PREPARE', 'CREATE', 'PROTECT', 'TRANSFER', 'VERIFY', 'RESTORE') NULL,
    `policyId` VARCHAR(191) NOT NULL,
    `serverId` VARCHAR(191) NOT NULL,
    `sourceArtifactId` VARCHAR(191) NULL,
    `restoreMode` ENUM('NEW_TARGET', 'OVERWRITE') NULL,
    `restoreTarget` VARCHAR(1024) NULL,
    `attempt` INTEGER NOT NULL DEFAULT 1,
    `maxAttempts` INTEGER NOT NULL DEFAULT 3,
    `runAfter` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `scheduledFor` DATETIME(3) NULL,
    `bytesDone` BIGINT NOT NULL DEFAULT 0,
    `bytesTotal` BIGINT NULL,
    `cancelRequested` BOOLEAN NOT NULL DEFAULT false,
    `error` TEXT NULL,
    `requestedById` VARCHAR(191) NULL,
    `claimedAt` DATETIME(3) NULL,
    `heartbeatAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Job_serverId_status_runAfter_idx`(`serverId`, `status`, `runAfter`),
    INDEX `Job_policyId_status_idx`(`policyId`, `status`),
    INDEX `Job_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `Job_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `JobEvent` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `jobId` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `level` ENUM('INFO', 'WARN', 'ERROR') NOT NULL DEFAULT 'INFO',
    `stage` ENUM('PREPARE', 'CREATE', 'PROTECT', 'TRANSFER', 'VERIFY', 'RESTORE') NULL,
    `message` TEXT NOT NULL,

    INDEX `JobEvent_jobId_id_idx`(`jobId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Artifact` (
    `id` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NULL,
    `policyId` VARCHAR(191) NOT NULL,
    `storageId` VARCHAR(191) NOT NULL,
    `objectKey` VARCHAR(1024) NOT NULL,
    `uploadId` VARCHAR(1024) NULL,
    `versionId` VARCHAR(255) NULL,
    `etag` VARCHAR(191) NULL,
    `size` BIGINT NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `partSize` INTEGER NOT NULL,
    `partCount` INTEGER NOT NULL,
    `partMd5s` JSON NOT NULL,
    `format` VARCHAR(191) NOT NULL,
    `encrypted` BOOLEAN NOT NULL,
    `status` ENUM('UPLOADING', 'VERIFIED', 'MISMATCH', 'DELETED') NOT NULL DEFAULT 'UPLOADING',
    `verifiedAt` DATETIME(3) NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Artifact_jobId_key`(`jobId`),
    INDEX `Artifact_policyId_status_createdAt_idx`(`policyId`, `status`, `createdAt`),
    INDEX `Artifact_storageId_status_idx`(`storageId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AuditEvent` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `actorType` ENUM('USER', 'AGENT', 'SYSTEM') NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `actorName` VARCHAR(191) NULL,
    `action` VARCHAR(191) NOT NULL,
    `targetType` VARCHAR(191) NULL,
    `targetId` VARCHAR(191) NULL,
    `targetName` VARCHAR(191) NULL,
    `details` JSON NULL,
    `ip` VARCHAR(191) NULL,

    INDEX `AuditEvent_at_idx`(`at`),
    INDEX `AuditEvent_targetType_targetId_idx`(`targetType`, `targetId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Setting` (
    `key` VARCHAR(191) NOT NULL,
    `value` JSON NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `EnrollmentToken` ADD CONSTRAINT `EnrollmentToken_serverId_fkey` FOREIGN KEY (`serverId`) REFERENCES `Server`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AgentCredential` ADD CONSTRAINT `AgentCredential_serverId_fkey` FOREIGN KEY (`serverId`) REFERENCES `Server`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BackupPolicy` ADD CONSTRAINT `BackupPolicy_serverId_fkey` FOREIGN KEY (`serverId`) REFERENCES `Server`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BackupPolicy` ADD CONSTRAINT `BackupPolicy_storageId_fkey` FOREIGN KEY (`storageId`) REFERENCES `StorageConnection`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Job` ADD CONSTRAINT `Job_policyId_fkey` FOREIGN KEY (`policyId`) REFERENCES `BackupPolicy`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Job` ADD CONSTRAINT `Job_serverId_fkey` FOREIGN KEY (`serverId`) REFERENCES `Server`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Job` ADD CONSTRAINT `Job_sourceArtifactId_fkey` FOREIGN KEY (`sourceArtifactId`) REFERENCES `Artifact`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `JobEvent` ADD CONSTRAINT `JobEvent_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `Job`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Artifact` ADD CONSTRAINT `Artifact_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `Job`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Artifact` ADD CONSTRAINT `Artifact_policyId_fkey` FOREIGN KEY (`policyId`) REFERENCES `BackupPolicy`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Artifact` ADD CONSTRAINT `Artifact_storageId_fkey` FOREIGN KEY (`storageId`) REFERENCES `StorageConnection`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
