-- AlterTable
ALTER TABLE `BackupPolicy` MODIFY `sourceType` ENUM('MYSQL', 'POSTGRES', 'DIRECTORY') NOT NULL;
