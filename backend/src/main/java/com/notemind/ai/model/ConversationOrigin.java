package com.notemind.ai.model;

import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;

/**
 * 会话的创建入口，决定它出现在哪个列表。
 *
 * <p>数据库里存字符串而不是用数据库枚举类型：加新入口时不用改 schema。
 */
public enum ConversationOrigin {
    ASSISTANT,
    NOTE,
    KNOWLEDGE;

    /** 缺省为 ASSISTANT；无法识别时抛参数错误，避免脏值落到库 */
    public static ConversationOrigin parse(String raw) {
        if (raw == null || raw.isBlank()) {
            return ASSISTANT;
        }
        for (ConversationOrigin origin : values()) {
            if (origin.name().equalsIgnoreCase(raw.trim())) {
                return origin;
            }
        }
        throw new BusinessException(ErrorCode.PARAM_INVALID, "未知的会话来源：" + raw);
    }
}
