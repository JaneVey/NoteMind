-- ============================================================
-- NoteMind 数据库初始化脚本
--
-- 目标镜像：pgvector/pgvector:pg16
-- 数据库名：notemind
-- 最后更新：2026-11-18（新增知识库三张表）
--
-- 使用方式（二选一）：
--   1) Docker：docker-compose 将本文件挂载到 /docker-entrypoint-initdb.d/init.sql，
--      容器首次初始化数据卷时自动执行
--   2) 手动：createdb notemind && psql -d notemind -f init.sql
--
-- 当前建表进度（全部业务表已定稿）：
--   ✅ 公共表：sys_user / sys_user_oauth / user_profile / sys_operation_log / sys_feedback
--   ✅ 笔记表：note_notebook / note_folder / note / note_link
--   ✅ AI 表：ai_config / ai_conversation / ai_message / prompt_shortcut
--   ✅ 知识库表：knowledge_base / knowledge_document / knowledge_chunk
--
-- 本脚本遵循的规范要点：
--   1. 时间字段一律 TIMESTAMPTZ（跨时区安全；与设计文档保持一致）
--   2. 不使用 ON DELETE CASCADE —— 删除的级联语义由应用层显式决定
--   3. 每张表在注释块中声明【删除策略】
--   4. 索引命名 idx_ / uk_ / pk_
--   5. 布尔字段 is_xxx；Java 侧属性名不带 is 前缀（用 @TableField 映射）
-- ============================================================

-- ============================================================
-- 0. 扩展
-- ============================================================
CREATE EXTENSION IF NOT EXISTS vector;   -- 向量检索（pgvector）

-- citext：大小写不敏感文本。
-- 用于 username 与 email —— 两者在语义上都不区分大小写
-- （Admin 与 admin 是同一个账号，Foo@x.com 与 foo@x.com 是同一个邮箱）。
-- 放在数据库层面保证，比在应用层手动 lower() 可靠：
-- 应用层只要有一处忘了规范化，就会产生重复账号。
CREATE EXTENSION IF NOT EXISTS citext;

-- pg_trgm：三元组相似度索引。搜消息正文用 ILIKE '%关键词%'，
-- 普通 B-Tree 对前后都带通配符的查询完全用不上，GIN(gin_trgm_ops) 才能加速。
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 会话默认时区设为东八区。
-- 只影响 psql / Navicat 等客户端「默认怎么显示」：时间列一律 TIMESTAMPTZ，
-- 存的是时间点、不存时区，因此数据本身不受这里影响。
-- 不写死库名：DB_NAME 被改后写死的 ALTER 会报错，而初始化脚本一报错就整个中断。
DO $$
BEGIN
    EXECUTE format('ALTER DATABASE %I SET TimeZone = ''Asia/Shanghai''', current_database());
END $$;

-- ============================================================
-- 1. sys_user  用户（登录账号）
--    删除策略：硬删（注销即物理删除）
--    说明：本项目没有"注销后保留审计线索"的需求，因此不引入逻辑删除。
--          逻辑删除会让 username 的唯一索引变复杂（需改为部分索引），
--          在需求明确之前不引入这层复杂度。
--
--    ★ 2026-10-08 认证重设计后的变更：
--      · username / email 改为 CITEXT（大小写不敏感唯一）
--      · email 由可空改为 NOT NULL + 唯一 —— 它是账号找回的唯一途径
--      · password 由 NOT NULL 改为可空 —— OAuth 用户没有密码
--      · 新增 email_verified / status / last_login_at
-- ============================================================
CREATE TABLE sys_user (
    id             BIGSERIAL    PRIMARY KEY,
    username       CITEXT       NOT NULL,
    password       VARCHAR(500),
    email          CITEXT       NOT NULL,
    email_verified BOOLEAN      NOT NULL DEFAULT FALSE,
    nickname       VARCHAR(100),
    avatar         VARCHAR(500),
    status         VARCHAR(20)  NOT NULL DEFAULT 'active',
    last_login_at  TIMESTAMPTZ,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  sys_user                IS '用户（登录账号）';
COMMENT ON COLUMN sys_user.password       IS 'BCrypt 哈希。为 NULL 表示该账号只能通过第三方登录（如 GitHub）';
COMMENT ON COLUMN sys_user.email          IS '必填，用于账号找回；大小写不敏感唯一';
COMMENT ON COLUMN sys_user.email_verified IS '邮箱是否已验证。未验证的账号仍可正常使用，界面引导验证';
COMMENT ON COLUMN sys_user.status         IS '账号状态：active / disabled。用 VARCHAR 而非 PG ENUM，避免改值要写 DDL';
COMMENT ON COLUMN sys_user.last_login_at  IS '最近登录时间，登录审计用';
COMMENT ON COLUMN sys_user.avatar         IS '头像 URL（MinIO 或外部链接）';

-- 唯一索引：应用层的注册查重在并发下存在竞态，
-- 最终一致性由数据库唯一索引兜底
CREATE UNIQUE INDEX uk_sys_user_username ON sys_user (username);
CREATE UNIQUE INDEX uk_sys_user_email    ON sys_user (email);

-- ============================================================
-- 2. sys_user_oauth  第三方账号绑定
--    删除策略：硬删（解绑即删除记录）
--    说明：一个用户可以绑定多个第三方平台；一个第三方账号只能绑定一个用户
-- ============================================================
CREATE TABLE sys_user_oauth (
    id                BIGSERIAL    PRIMARY KEY,
    user_id           BIGINT       NOT NULL REFERENCES sys_user (id),
    provider          VARCHAR(32)  NOT NULL,
    provider_user_id  VARCHAR(128) NOT NULL,
    provider_username VARCHAR(128),
    avatar_url        VARCHAR(500),
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  sys_user_oauth                   IS '第三方账号绑定（GitHub 等）';
COMMENT ON COLUMN sys_user_oauth.provider          IS '平台标识：github（预留 google / wechat）';
COMMENT ON COLUMN sys_user_oauth.provider_user_id  IS '第三方平台的用户唯一 ID —— 绑定关系以它为准，不用邮箱或用户名';
COMMENT ON COLUMN sys_user_oauth.provider_username IS '第三方平台的用户名/昵称，仅用于展示';
COMMENT ON COLUMN sys_user_oauth.avatar_url        IS '第三方平台的头像，可在用户未上传头像时作为默认值';

CREATE UNIQUE INDEX uk_sys_user_oauth_provider ON sys_user_oauth (provider, provider_user_id);
CREATE INDEX        idx_sys_user_oauth_user_id ON sys_user_oauth (user_id);

-- ============================================================
-- 3. user_profile  用户画像
--    删除策略：硬删（随用户删除）
--    说明：一个用户一条记录，内容注入 System Prompt
-- ============================================================
CREATE TABLE user_profile (
    id                BIGSERIAL     PRIMARY KEY,
    user_id           BIGINT        NOT NULL REFERENCES sys_user (id),
    identity          VARCHAR(100),
    tech_stack        VARCHAR(500),
    answer_preference VARCHAR(1000),
    custom_prompt     TEXT,
    is_enabled        BOOLEAN       NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  user_profile            IS '用户画像（注入 System Prompt）';
COMMENT ON COLUMN user_profile.identity   IS '身份，如"学生"、"后端开发"';
COMMENT ON COLUMN user_profile.is_enabled IS '是否注入对话；对应 Java 属性 enabled';

CREATE UNIQUE INDEX uk_user_profile_user_id ON user_profile (user_id);


-- ============================================================
-- 4. sys_operation_log  操作日志
--    删除策略：只追加，不删除（保留期由运维策略决定，本期不做清理）
--    说明：故意不设 updated_at —— 本表只追加、不修改
-- ============================================================
CREATE TABLE sys_operation_log (
    id            BIGSERIAL     PRIMARY KEY,
    user_id       BIGINT,
    module        VARCHAR(50)   NOT NULL,
    operation     VARCHAR(100)  NOT NULL,
    http_method   VARCHAR(10),
    request_uri   VARCHAR(500),
    request_param TEXT,
    success       BOOLEAN       NOT NULL DEFAULT TRUE,
    error_code    INTEGER,
    error_message VARCHAR(1000),
    client_ip     VARCHAR(64),
    user_agent    VARCHAR(500),
    duration_ms   INTEGER,
    created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  sys_operation_log               IS '操作日志（审计与问题排查）';
COMMENT ON COLUMN sys_operation_log.module        IS '模块：auth / user / note / knowledge / ai';
COMMENT ON COLUMN sys_operation_log.operation     IS '操作名：REGISTER / LOGIN / CREATE_NOTE ...';
COMMENT ON COLUMN sys_operation_log.request_param IS '请求参数快照，必须脱敏（禁止记录密码、API Key）';
COMMENT ON COLUMN sys_operation_log.error_code    IS '失败时的业务错误码（见 ErrorCode 枚举）';

CREATE INDEX idx_sys_operation_log_user_id    ON sys_operation_log (user_id);
CREATE INDEX idx_sys_operation_log_module     ON sys_operation_log (module);
CREATE INDEX idx_sys_operation_log_created_at ON sys_operation_log (created_at DESC);

-- 4.1 sys_feedback 用户反馈
--     删除策略：硬删
--     说明：不绑定具体业务。target_type + target_id 指向被反馈的对象
--           （如 ai_message:12、document:5），以后任何模块都能复用。
CREATE TABLE sys_feedback (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES sys_user (id),
    target_type VARCHAR(30)  NOT NULL,
    target_id   BIGINT,
    category    VARCHAR(50)  NOT NULL,
    content     TEXT,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  sys_feedback             IS '用户反馈（通用，不限于 AI）';
COMMENT ON COLUMN sys_feedback.target_type IS '被反馈对象类型：ai_message / note / document ...';
COMMENT ON COLUMN sys_feedback.target_id   IS '被反馈对象 id；对象已删除时仍保留记录';
COMMENT ON COLUMN sys_feedback.category    IS '系统预设的反馈分类，见 FeedbackCategory';
COMMENT ON COLUMN sys_feedback.content     IS '用户补充说明，可为空';

CREATE INDEX idx_sys_feedback_user_id ON sys_feedback (user_id);
CREATE INDEX idx_sys_feedback_target  ON sys_feedback (target_type, target_id);

-- ============================================================
-- 5. 笔记模块
-- ============================================================
-- 删除策略：note_notebook / note_folder / note 软删；note_link 硬删（派生数据）
-- 不使用 ON DELETE CASCADE，级联语义由 Service 层显式决定
-- 正文只存 Markdown，HTML 由前端渲染；列表摘要用 LEFT(content_md, N) 实时截取

-- 5.1 note_notebook 笔记本
--     删除策略：软删
--     说明：删除笔记本时，其下文件夹与笔记的处置由 Service 层显式决定
CREATE TABLE note_notebook (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES sys_user (id),
    name        VARCHAR(255) NOT NULL,
    description VARCHAR(1000),
    icon        VARCHAR(500) NOT NULL DEFAULT '📒',
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    is_deleted  BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_note_notebook_user_id ON note_notebook (user_id);

-- 5.2 note_folder 文件夹
--     删除策略：软删
--     说明：parent_id 为 NULL 表示根目录；删除父文件夹时子文件夹与笔记的处置由 Service 层显式决定
CREATE TABLE note_folder (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES sys_user (id),
    notebook_id BIGINT       NOT NULL REFERENCES note_notebook (id),
    parent_id   BIGINT       REFERENCES note_folder (id),
    name        VARCHAR(255) NOT NULL,
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    is_deleted  BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_note_folder_user_id     ON note_folder (user_id);
CREATE INDEX idx_note_folder_notebook_id ON note_folder (notebook_id);
CREATE INDEX idx_note_folder_parent_id   ON note_folder (parent_id);
-- 同一父目录下不允许重名；软删的记录不参与，所以删掉后可以重建同名
CREATE UNIQUE INDEX uk_note_folder_name
    ON note_folder (notebook_id, COALESCE(parent_id, 0), name)
    WHERE is_deleted = FALSE;

-- 5.3 note 笔记
--     删除策略：软删
--     说明：folder_id 为 NULL 表示在笔记本根目录
CREATE TABLE note (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES sys_user (id),
    notebook_id BIGINT       NOT NULL REFERENCES note_notebook (id),
    folder_id   BIGINT       REFERENCES note_folder (id),
    title       VARCHAR(500) NOT NULL DEFAULT '未命名笔记',
    content_md  TEXT,
    word_count  INTEGER      NOT NULL DEFAULT 0,
    is_pinned   BOOLEAN      NOT NULL DEFAULT FALSE,
    is_deleted  BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_note_user_id            ON note (user_id);
CREATE INDEX idx_note_notebook_id        ON note (notebook_id);
CREATE INDEX idx_note_folder_id          ON note (folder_id);
CREATE INDEX idx_note_user_id_updated_at ON note (user_id, updated_at DESC);
-- 同一父级下标题唯一；不同文件夹允许重名，双链用 [[文件夹/标题]] 消歧。
-- folder_id 为 NULL（根目录）时普通唯一索引不会判重，必须用 COALESCE。
CREATE UNIQUE INDEX uk_note_title_per_folder
    ON note (notebook_id, COALESCE(folder_id, 0), title)
    WHERE is_deleted = FALSE;

-- 5.4 note_link 双向链接
--     删除策略：硬删
--     说明：派生数据，可从正文重新解析；只追加，不设 updated_at
CREATE TABLE note_link (
    id             BIGSERIAL PRIMARY KEY,
    user_id        BIGINT      NOT NULL REFERENCES sys_user (id),
    source_note_id BIGINT      NOT NULL REFERENCES note (id),
    target_note_id BIGINT      NOT NULL REFERENCES note (id),
    link_type      VARCHAR(20) NOT NULL DEFAULT 'wikilink',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uk_note_link_source_target ON note_link (source_note_id, target_note_id);
CREATE INDEX        idx_note_link_user_id      ON note_link (user_id);
CREATE INDEX        idx_note_link_target       ON note_link (target_note_id);

-- 5.5 note_image 笔记图片
--     删除策略：硬删（记录与 MinIO 对象一起删，由 Service 显式处理）
--     说明：笔记用 ![[文件名]] 引用，名字在同一用户下必须唯一；
--          content_hash 用于粘贴去重——同一张图只存一份。
--          不用外键级联：删用户时图片由 Service 决定怎么处理。
CREATE TABLE note_image (
    id           BIGSERIAL PRIMARY KEY,
    user_id      BIGINT       NOT NULL REFERENCES sys_user (id),
    file_name    VARCHAR(200) NOT NULL,
    object_key   VARCHAR(500) NOT NULL,
    content_hash VARCHAR(64)  NOT NULL,
    size_bytes   BIGINT       NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uk_note_image_user_name   ON note_image (user_id, file_name);
CREATE UNIQUE INDEX uk_note_image_user_hash   ON note_image (user_id, content_hash);
CREATE INDEX        idx_note_image_user_time  ON note_image (user_id, created_at DESC);

-- ============================================================
-- 6. AI 助手模块
-- ============================================================
-- 删除策略：四张表全部硬删（见《04-数据库设计规范》4.4）
-- 不使用 ON DELETE CASCADE：删除会话时其消息由 Service 显式删除
--
-- 上下文不绑定在会话上：笔记与知识库是每次请求携带的上下文，
-- 实际用了什么记录在 ai_message.metadata 里（快照，不是指针），
-- 因此删笔记、删知识库都不影响历史会话。
-- 会话只记录「创建入口」与「默认思路范围」，三个入口各自只看自己的列表。

-- 6.1 ai_config 供应商配置
--     删除策略：硬删
--     说明：API Key 必须加密存储，读取接口只回显后四位
CREATE TABLE ai_config (
    id                BIGSERIAL PRIMARY KEY,
    user_id           BIGINT       NOT NULL REFERENCES sys_user (id),
    provider_name     VARCHAR(50)  NOT NULL,
    display_name      VARCHAR(100) NOT NULL,
    api_key_encrypted VARCHAR(500) NOT NULL,
    api_base_url      VARCHAR(500) NOT NULL,
    chat_model        VARCHAR(100) NOT NULL,
    embedding_model   VARCHAR(100),
    is_active         BOOLEAN      NOT NULL DEFAULT FALSE,
    sort_order        INTEGER      NOT NULL DEFAULT 0,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  ai_config                   IS 'AI 供应商配置';
COMMENT ON COLUMN ai_config.provider_name     IS '供应商标识：deepseek / openai / siliconflow / gemini';
COMMENT ON COLUMN ai_config.api_key_encrypted IS 'AES-GCM 密文；密钥来自环境变量，禁止存明文';
COMMENT ON COLUMN ai_config.embedding_model   IS '向量模型，知识库模块使用；纯对话场景可为空';

CREATE INDEX idx_ai_config_user_id     ON ai_config (user_id);
CREATE INDEX idx_ai_config_user_active ON ai_config (user_id, is_active);

-- 6.2 ai_conversation 会话
--     删除策略：硬删（用户主动删除即永久删除）
--     说明：origin 决定会话出现在哪个列表：
--             ASSISTANT 主页 AI 助手 / NOTE 笔记侧边栏 / KNOWLEDGE 知识库页
--           notebook_id 是笔记侧边栏创建的会话的默认思路范围，可为空。
--           knowledge_base_id 随知识库模块加入（届时补外键）。
CREATE TABLE ai_conversation (
    id            BIGSERIAL PRIMARY KEY,
    user_id       BIGINT       NOT NULL REFERENCES sys_user (id),
    title         VARCHAR(255) NOT NULL DEFAULT '新对话',
    origin        VARCHAR(20)  NOT NULL DEFAULT 'ASSISTANT',
    notebook_id   BIGINT       REFERENCES note_notebook (id),
    provider_name VARCHAR(50),
    model         VARCHAR(100),
    is_favorite   BOOLEAN      NOT NULL DEFAULT FALSE,
    message_count INTEGER      NOT NULL DEFAULT 0,
    token_usage   INTEGER      NOT NULL DEFAULT 0,
    context_tokens INTEGER,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  ai_conversation            IS 'AI 会话';
COMMENT ON COLUMN ai_conversation.origin     IS '创建入口：ASSISTANT / NOTE / KNOWLEDGE，列表按它分区';
COMMENT ON COLUMN ai_conversation.notebook_id IS '默认思路范围（笔记侧边栏创建时记当前笔记本）；为空表示无默认范围';
COMMENT ON COLUMN ai_conversation.provider_name IS '最近一次使用的供应商，用于恢复下拉选中项';
COMMENT ON COLUMN ai_conversation.context_tokens IS '最后一次回答实际使用的上下文 token 数；删除消息后置空，由前端按剩余内容估算';

CREATE INDEX idx_ai_conversation_user_id              ON ai_conversation (user_id);
CREATE INDEX idx_ai_conversation_user_origin_updated  ON ai_conversation (user_id, origin, updated_at DESC);
CREATE INDEX idx_ai_conversation_notebook_id          ON ai_conversation (notebook_id);

-- 6.3 ai_message 消息
--     删除策略：硬删（随会话删除，由 Service 显式删除）
--     说明：reasoning_content 与正文可能一样长，独立成列而不放 metadata
CREATE TABLE ai_message (
    id                BIGSERIAL PRIMARY KEY,
    user_id           BIGINT      NOT NULL REFERENCES sys_user (id),
    conversation_id   BIGINT      NOT NULL REFERENCES ai_conversation (id),
    role              VARCHAR(20) NOT NULL,
    content           TEXT        NOT NULL,
    reasoning_content TEXT,
    metadata          JSONB,
    reply_to_message_id BIGINT,
    question_group_id BIGINT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  ai_message                   IS 'AI 消息';
COMMENT ON COLUMN ai_message.role              IS 'user / assistant / system';
COMMENT ON COLUMN ai_message.reasoning_content IS '思考链；模型未输出思考时为空';
COMMENT ON COLUMN ai_message.metadata          IS '本轮上下文快照与引用，字段结构见《04-数据库设计规范》5.2';
COMMENT ON COLUMN ai_message.question_group_id IS '编辑提问时指向原始提问 id；为空表示自己就是原提问';

CREATE INDEX idx_ai_message_user_id      ON ai_message (user_id);
CREATE INDEX idx_ai_message_conversation ON ai_message (conversation_id, created_at);
-- 同一条提问的多次回答共享 reply_to_message_id，用于「重新生成」的版本翻页
CREATE INDEX idx_ai_message_reply_to     ON ai_message (reply_to_message_id);
-- 同一条提问的多个版本共享 question_group_id，用于「编辑提问」的版本翻页
CREATE INDEX idx_ai_message_question_group ON ai_message (question_group_id);
-- 全文检索走 ILIKE，需要三元组 GIN 索引；数据量继续增长时改用 pg_jieba + tsvector
CREATE INDEX idx_ai_message_content_trgm ON ai_message USING GIN (content gin_trgm_ops);

-- 6.4 prompt_shortcut Prompt 快捷指令
--     删除策略：硬删
--     说明：prompt 中的占位符是 {selection}，不是 {content}
CREATE TABLE prompt_shortcut (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES sys_user (id),
    name        VARCHAR(100) NOT NULL,
    prompt      TEXT         NOT NULL,
    description VARCHAR(500),
    is_preset   BOOLEAN      NOT NULL DEFAULT FALSE,
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    is_enabled  BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  prompt_shortcut           IS 'Prompt 快捷指令';
COMMENT ON COLUMN prompt_shortcut.is_preset IS '系统预设不可删除';

CREATE INDEX idx_prompt_shortcut_user_id ON prompt_shortcut (user_id);

-- ============================================================
-- 7. 知识库模块
-- ============================================================
-- 删除策略：knowledge_base / knowledge_document 软删；knowledge_chunk 硬删（派生数据、量大）
-- 不使用 ON DELETE CASCADE：删除知识库时文档与知识块的处置由 Service 显式决定
--
-- 文档处理状态机：pending → processing → done | failed
-- 上传接口立即返回，解析、分块与向量化走后台任务，前端轮询状态

-- 7.1 knowledge_base 知识库
--     删除策略：软删
CREATE TABLE knowledge_base (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES sys_user (id),
    name        VARCHAR(255) NOT NULL,
    icon        VARCHAR(500) NOT NULL DEFAULT '📚',
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    is_deleted  BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE knowledge_base IS '知识库';

CREATE INDEX idx_knowledge_base_user_id      ON knowledge_base (user_id);
CREATE INDEX idx_knowledge_base_user_updated ON knowledge_base (user_id, updated_at DESC);
-- 同一用户下知识库不允许重名；软删的不参与，所以删掉后可以重建同名
CREATE UNIQUE INDEX uk_knowledge_base_name
    ON knowledge_base (user_id, name)
    WHERE is_deleted = FALSE;

-- 7.2 knowledge_document 文档
--     删除策略：软删
--     说明：note_id 只在「笔记加入知识库」时有值；raw_content 保存解析后的纯文本，
--           换分块策略或换 Embedding 模型时可以直接重建，不必重新解析原文件
CREATE TABLE knowledge_document (
    id                BIGSERIAL PRIMARY KEY,
    user_id           BIGINT       NOT NULL REFERENCES sys_user (id),
    knowledge_base_id BIGINT       NOT NULL REFERENCES knowledge_base (id),
    note_id           BIGINT       REFERENCES note (id),
    file_name         VARCHAR(500) NOT NULL,
    file_type         VARCHAR(20)  NOT NULL,
    file_size         BIGINT       NOT NULL DEFAULT 0,
    storage_path      VARCHAR(500),
    raw_content       TEXT,
    chunk_status      VARCHAR(20)  NOT NULL DEFAULT 'pending',
    chunk_count       INTEGER      NOT NULL DEFAULT 0,
    tags              VARCHAR(500),
    error_message     VARCHAR(1000),
    imported_at       TIMESTAMPTZ,
    is_deleted        BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  knowledge_document              IS '知识库文档';
COMMENT ON COLUMN knowledge_document.file_type     IS '扩展名：pdf / md / txt';
COMMENT ON COLUMN knowledge_document.storage_path  IS 'MinIO 对象键；由笔记导入时为空';
COMMENT ON COLUMN knowledge_document.raw_content   IS '解析后的纯文本；列表接口不返回';
COMMENT ON COLUMN knowledge_document.chunk_status  IS 'pending / processing / done / failed';
COMMENT ON COLUMN knowledge_document.error_message IS '处理失败时的原因';

CREATE INDEX idx_knowledge_document_user_id ON knowledge_document (user_id);
CREATE INDEX idx_knowledge_document_base    ON knowledge_document (knowledge_base_id, is_deleted);
CREATE INDEX idx_knowledge_document_status  ON knowledge_document (chunk_status);

-- 7.3 knowledge_chunk 知识块
--     删除策略：硬删（可从 raw_content 重新分块生成）
--     说明：knowledge_base_id 是冗余列，检索时按知识库过滤可以省一次 join；
--           向量索引暂不建（规范 6.1），数据量上来后再换 HNSW
CREATE TABLE knowledge_chunk (
    id                BIGSERIAL PRIMARY KEY,
    user_id           BIGINT      NOT NULL REFERENCES sys_user (id),
    document_id       BIGINT      NOT NULL REFERENCES knowledge_document (id),
    knowledge_base_id BIGINT      NOT NULL REFERENCES knowledge_base (id),
    chunk_index       INTEGER     NOT NULL,
    chunk_content     TEXT        NOT NULL,
    chunk_token_count INTEGER     NOT NULL DEFAULT 0,
    embedding         VECTOR(1024),
    source_info       JSONB,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  knowledge_chunk              IS '知识块（RAG 检索的最小单位）';
COMMENT ON COLUMN knowledge_chunk.embedding    IS '向量，维度必须与 Embedding 模型一致（bge-m3 = 1024）';
COMMENT ON COLUMN knowledge_chunk.source_info  IS '引用溯源，字段结构见《04-数据库设计规范》5.2';

CREATE UNIQUE INDEX uk_knowledge_chunk_doc_index ON knowledge_chunk (document_id, chunk_index);
CREATE INDEX idx_knowledge_chunk_user_id ON knowledge_chunk (user_id);
CREATE INDEX idx_knowledge_chunk_base    ON knowledge_chunk (knowledge_base_id);

-- 业务表已全部设计完成。新增表时必须遵守《04-数据库设计规范》，特别注意：
--   · 所有业务表带 user_id 并建索引（多用户隔离的唯一依据，且每个查询都必须带上它）
--   · 不使用 ON DELETE CASCADE
--   · 每张表注释中声明删除策略

-- ============================================================
-- 8. Redis 中使用的键（不建表，此处登记以便查阅）
-- ============================================================
-- Refresh Token 与限流计数都放 Redis，不建表 —— TTL 天然契合"到期即失效"。
-- 键的完整定义见《03-系统设计/用户系统设计.md》第七节：
--
--   refresh:{sha256(token)}       → 会话信息            TTL 7 天 / 30 天（记住我）
--   refresh:user:{userId}         → SET(该用户全部 tokenHash)   用于列出设备与强制下线
--   refresh:used:{sha256(token)}  → 重用检测标记        TTL = 原有效期
--   oauth:state:{state}           → OAuth CSRF 防护     TTL 10 分钟
--   auth:fail:ip:{ip}             → 登录失败计数        TTL 15 分钟
--   auth:fail:id:{identifier}     → 登录失败计数        TTL 15 分钟
--
-- ★ 安全要点：refresh token 在 Redis 里存的是 sha256 哈希，不是原文 ——
--   与密码同理，Redis 被读走也不能直接使用。

-- ============================================================
-- 9. 种子数据
-- ============================================================
-- 默认管理员。密码明文：admin123456
-- ⚠️ 仅开发环境使用，部署到公网前必须修改
-- 哈希由 bcryptjs 生成，前缀由 $2b$ 规范化为 $2a$
-- （对 ≤72 字节的密码，bcrypt 2a 与 2b 的验证结果完全一致）
INSERT INTO sys_user (id, username, password, email, email_verified, nickname)
VALUES (1, 'admin',
        '$2a$10$IieD705/P1uMjDESYZQA0.3xS/N5gUPpJ2nSImezICb86SOkSJBMC',
        'admin@notemind.local', TRUE, '管理员')
ON CONFLICT (username) DO NOTHING;

INSERT INTO user_profile (user_id, identity, tech_stack, answer_preference, custom_prompt)
VALUES (1, '学生', 'Java, Spring Boot, Vue3',
        '详细且结构化的回答，结合实际代码示例',
        '你是一位经验丰富的技术导师，请用清晰、工程化的语言回答问题。优先从实际应用场景出发，再深入原理。')
ON CONFLICT (user_id) DO NOTHING;

-- 上面手工插入了显式 id，需要把自增序列推到最大值之后，否则后续插入会主键冲突
SELECT setval('sys_user_id_seq', GREATEST((SELECT MAX(id) FROM sys_user), 1));

-- 管理员的默认笔记本；新注册用户的默认笔记本由 AuthServiceImpl 在注册事务里创建
INSERT INTO note_notebook (id, user_id, name, description, icon, sort_order)
VALUES (1, 1, '我的笔记', NULL, '📒', 0)
ON CONFLICT (id) DO NOTHING;

SELECT setval('note_notebook_id_seq', GREATEST((SELECT MAX(id) FROM note_notebook), 1));
