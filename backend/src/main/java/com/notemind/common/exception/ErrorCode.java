package com.notemind.common.exception;

import lombok.Getter;

/**
 * 业务错误码。
 *
 * <p>HTTP 状态码与业务码分两条线：HTTP 表达协议语义（400 参数/业务拒绝、401 未认证、
 * 403 无权限、404 不存在、500 服务端错误），业务码精确定位原因，按模块分段
 * （1xxx 通用、2xxx 用户与认证、3xxx 笔记、4xxx 知识库、5xxx AI）。
 *
 * <p>新增错误码：在对应模块段内追加，不要复用别人的码，不要跳号太多。
 */
@Getter
public enum ErrorCode {

    // ---------- 1xxx 通用 ----------
    PARAM_INVALID(1001, 400, "参数校验失败"),
    UNAUTHORIZED(1002, 401, "未登录或登录已过期"),
    FORBIDDEN(1003, 403, "没有访问权限"),
    RESOURCE_NOT_FOUND(1004, 404, "资源不存在"),
    SYSTEM_ERROR(1005, 500, "服务器内部错误"),
    METHOD_NOT_ALLOWED(1006, 405, "请求方法不支持"),

    // ---------- 2xxx 用户与认证 ----------
    USERNAME_EXISTS(2001, 400, "用户名已存在"),
    LOGIN_FAILED(2002, 401, "用户名或密码错误"),
    USER_NOT_FOUND(2003, 400, "用户不存在或已注销"),
    OLD_PASSWORD_WRONG(2004, 400, "旧密码错误"),
    PASSWORD_UNCHANGED(2005, 400, "新密码不能与旧密码相同"),
    OAUTH_ACCOUNT_ONLY(2006, 400, "该账号使用第三方登录，请用 GitHub 登录"),
    LOGIN_TOO_FREQUENT(2007, 429, "登录尝试过于频繁，请稍后再试"),
    EMAIL_EXISTS(2008, 400, "邮箱已被注册"),
    REFRESH_TOKEN_INVALID(2009, 401, "登录状态已失效，请重新登录"),
    OAUTH_FAILED(2010, 400, "第三方登录失败，请重试"),
    OAUTH_ALREADY_BOUND(2011, 400, "该第三方账号已绑定其他用户"),
    ACCOUNT_DISABLED(2012, 403, "账号已被禁用"),

    // ---------- 3xxx 笔记 ----------
    NOTE_NOT_FOUND(3001, 404, "笔记不存在"),
    NOTEBOOK_NOT_FOUND(3002, 404, "笔记本不存在"),
    FOLDER_NOT_FOUND(3003, 404, "文件夹不存在"),
    NOTEBOOK_NOT_EMPTY(3004, 400, "笔记本下还有内容，无法删除"),
    FOLDER_NOT_EMPTY(3005, 400, "文件夹下还有内容，无法删除"),
    FOLDER_NAME_EXISTS(3006, 400, "已存在同名文件夹"),
    NOTE_TITLE_EXISTS(3007, 400, "同一文件夹下已存在同名笔记"),
    NOTE_IMAGE_NOT_FOUND(3008, 404, "图片不存在"),
    NOTE_IMAGE_NAME_EXISTS(3009, 400, "已存在同名图片"),

    // ---------- 4xxx 知识库 ----------
    KNOWLEDGE_BASE_NOT_FOUND(4001, 404, "知识库不存在"),
    DOCUMENT_NOT_FOUND(4002, 404, "文档不存在"),
    DOCUMENT_PARSE_FAILED(4003, 400, "文档解析失败"),
    DOCUMENT_NEED_OCR(4004, 400, "该文件无文本层，需 OCR（暂不支持）"),
    DOCUMENT_UNSUPPORTED_TYPE(4005, 400, "不支持的文件类型"),

    KNOWLEDGE_BASE_NOT_EMPTY(4006, 400, "知识库下还有文档，无法删除"),
    KNOWLEDGE_BASE_NAME_EXISTS(4007, 400, "已存在同名知识库"),
    DOCUMENT_NAME_EXISTS(4008, 400, "该知识库下已存在同名文件"),

    // ---------- 5xxx AI ----------
    AI_NOT_CONFIGURED(5001, 400, "尚未配置 AI 模型"),
    AI_CALL_FAILED(5002, 500, "模型调用失败"),
    AI_CONVERSATION_NOT_FOUND(5003, 404, "对话不存在"),
    AI_MESSAGE_NOT_FOUND(5004, 404, "消息不存在");

    /** 业务码，返回给前端的 {@code Result.code} */
    private final int code;

    /** 对应的 HTTP 状态码 */
    private final int httpStatus;

    /** 默认提示文案（可被 BusinessException 覆盖） */
    private final String message;

    ErrorCode(int code, int httpStatus, String message) {
        this.code = code;
        this.httpStatus = httpStatus;
        this.message = message;
    }
}
