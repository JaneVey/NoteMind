package com.notemind.knowledge.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

/**
 * 文档解析与分块的异步执行器。
 *
 * <p>与审计执行器同样的理由：Spring 默认的 {@code @Async} 执行器不限制线程数。
 * 拒绝策略不用 {@code CallerRunsPolicy} —— 队列满时退回上传请求的线程，
 * 解析一本 PDF 会把 HTTP 请求一直挂住。这里记 ERROR 后丢弃，文档停在 pending，
 * 用户可以在列表里点「重新解析」重试。
 */
@Slf4j
@Configuration
public class KnowledgeAsyncConfig {

    public static final String EXECUTOR_NAME = "knowledgeExecutor";

    @Bean(EXECUTOR_NAME)
    public ThreadPoolTaskExecutor knowledgeExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(2);
        executor.setMaxPoolSize(4);
        executor.setQueueCapacity(200);
        executor.setThreadNamePrefix("knowledge-");
        executor.setRejectedExecutionHandler((task, pool) -> log.error(
                "文档解析队列已满（活跃线程 {}，排队 {}），本次任务被丢弃",
                pool.getActiveCount(), pool.getQueue().size()));
        executor.initialize();
        return executor;
    }
}
