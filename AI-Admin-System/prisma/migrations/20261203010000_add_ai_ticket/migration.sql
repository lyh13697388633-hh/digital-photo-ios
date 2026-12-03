-- CreateTable
CREATE TABLE `ai_ticket` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `sn` VARCHAR(64) NOT NULL,
    `device_id` VARCHAR(64) NOT NULL,
    `token` VARCHAR(64) NOT NULL,
    `status` ENUM('OPEN', 'REPLIED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
    `locale` VARCHAR(10) NULL,
    `app_version` VARCHAR(30) NULL,
    `ip` VARCHAR(50) NULL,
    `last_message_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `last_staff_reply_at` DATETIME(3) NULL,
    `closed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ai_ticket_token_key`(`token`),
    INDEX `ai_ticket_status_last_message_at_idx`(`status`, `last_message_at`),
    INDEX `ai_ticket_sn_created_at_idx`(`sn`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ai_ticket_message` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `ticket_id` INTEGER NOT NULL,
    `author` ENUM('USER', 'SUPPORT') NOT NULL,
    `author_id` INTEGER NULL,
    `content` TEXT NOT NULL,
    `grant_id` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ai_ticket_message_ticket_id_created_at_idx`(`ticket_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ai_ticket_message` ADD CONSTRAINT `ai_ticket_message_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `ai_ticket`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
