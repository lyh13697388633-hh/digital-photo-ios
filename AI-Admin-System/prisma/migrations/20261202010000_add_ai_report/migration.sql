-- CreateTable
CREATE TABLE `ai_report` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `device_id` VARCHAR(64) NOT NULL,
    `ip` VARCHAR(50) NULL,
    `work_id` VARCHAR(32) NOT NULL,
    `reason` VARCHAR(20) NOT NULL,
    `comment` VARCHAR(500) NULL,
    `model` VARCHAR(80) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ai_report_device_id_created_at_idx`(`device_id`, `created_at`),
    INDEX `ai_report_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
