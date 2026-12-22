-- AlterTable
ALTER TABLE `StorageConnection` ADD COLUMN `driveAccountId` VARCHAR(191) NULL,
    ADD COLUMN `driveEmail` VARCHAR(191) NULL,
    ADD COLUMN `driveFolderId` VARCHAR(191) NULL,
    ADD COLUMN `driveTokenEnc` TEXT NULL,
    MODIFY `provider` ENUM('B2', 'S3', 'R2', 'OTHER', 'GDRIVE') NOT NULL;

-- AlterTable
ALTER TABLE `Artifact` MODIFY `uploadId` TEXT NULL;
