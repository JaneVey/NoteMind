package com.notemind.feedback.model;

import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;

/**
 * 反馈分类。
 *
 * <p>存枚举名而不是中文文案：文案会改，历史数据不该跟着变。
 * 前端负责把枚举名映射成界面上的标签。
 */
public enum FeedbackCategory {
    HARMFUL,
    FALSE_INFO,
    FACT_ERROR,
    SHALLOW,
    MISUNDERSTOOD,
    UNHELPFUL,
    OUTDATED_SOURCE,
    OTHER;

    public static FeedbackCategory parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "反馈分类不能为空");
        }
        try {
            return valueOf(raw.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "未知的反馈分类：" + raw);
        }
    }
}
