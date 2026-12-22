-- AlterTable
ALTER TABLE `Artifact` ADD COLUMN `source` JSON NULL;

-- AlterTable
ALTER TABLE `Job` ADD COLUMN `source` JSON NULL;
