package com.notemind.feedback.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@TableName("sys_feedback")
public class SysFeedback {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long userId;

    /** 被反馈对象类型，如 ai_message */
    private String targetType;

    private Long targetId;

    /** {@link com.notemind.feedback.model.FeedbackCategory} 的枚举名 */
    private String category;

    private String content;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;
}
