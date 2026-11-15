package com.notemind.ai.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@TableName("ai_config")
public class AiConfig {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long userId;

    private String providerName;

    private String displayName;

    /** AES-GCM 密文，禁止在日志与接口响应中出现 */
    private String apiKeyEncrypted;

    private String apiBaseUrl;

    private String chatModel;

    private String embeddingModel;

    @TableField("is_active")
    private Boolean active;

    private Integer sortOrder;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private OffsetDateTime updatedAt;
}
