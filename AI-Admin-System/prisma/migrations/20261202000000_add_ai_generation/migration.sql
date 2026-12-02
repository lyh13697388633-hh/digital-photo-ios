-- CreateTable
CREATE TABLE `ai_generation` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `device_id` VARCHAR(64) NOT NULL,
    `ip` VARCHAR(50) NULL,
    `provider` VARCHAR(30) NOT NULL,
    `model` VARCHAR(80) NOT NULL,
    `upstream_task_id` VARCHAR(64) NOT NULL,
    `status` ENUM('PENDING', 'SUCCEEDED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ai_generation_upstream_task_id_key`(`upstream_task_id`),
    INDEX `ai_generation_device_id_status_idx`(`device_id`, `status`),
    INDEX `ai_generation_ip_created_at_idx`(`ip`, `created_at`),
    INDEX `ai_generation_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
