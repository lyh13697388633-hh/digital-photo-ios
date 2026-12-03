-- CreateTable
CREATE TABLE `ai_device` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `sn` VARCHAR(64) NOT NULL,
    `provisioned` BOOLEAN NOT NULL DEFAULT false,
    `batch_no` VARCHAR(40) NULL,
    `activated_at` DATETIME(3) NULL,
    `last_seen_at` DATETIME(3) NULL,
    `last_ip` VARCHAR(50) NULL,
    `board_model` VARCHAR(60) NULL,
    `screen_model` VARCHAR(60) NULL,
    `firmware` VARCHAR(40) NULL,
    `app_version` VARCHAR(30) NULL,
    `free_total` INTEGER NULL,
    `free_used` INTEGER NOT NULL DEFAULT 0,
    `paid_total` INTEGER NOT NULL DEFAULT 0,
    `paid_used` INTEGER NOT NULL DEFAULT 0,
    `blocked` BOOLEAN NOT NULL DEFAULT false,
    `note` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ai_device_sn_key`(`sn`),
    INDEX `ai_device_last_seen_at_idx`(`last_seen_at`),
    INDEX `ai_device_batch_no_idx`(`batch_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ai_credit_grant` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `sn` VARCHAR(64) NOT NULL,
    `kind` ENUM('FREE', 'PAID') NOT NULL,
    `amount` INTEGER NOT NULL,
    `balance_after` INTEGER NULL,
    `reason` VARCHAR(255) NOT NULL,
    `operator_id` INTEGER NULL,
    `operator` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ai_credit_grant_sn_created_at_idx`(`sn`, `created_at`),
    INDEX `ai_credit_grant_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable
ALTER TABLE `ai_generation` ADD COLUMN `sn` VARCHAR(64) NULL,
    ADD COLUMN `billing` ENUM('FREE', 'PAID') NULL;

-- CreateIndex
CREATE INDEX `ai_generation_sn_status_idx` ON `ai_generation`(`sn`, `status`);
