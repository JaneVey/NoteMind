package com.notemind.knowledge.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.notemind.knowledge.config.KnowledgeAsyncConfig;
import com.notemind.knowledge.entity.KnowledgeChunk;
import com.notemind.knowledge.entity.KnowledgeDocument;
import com.notemind.knowledge.mapper.KnowledgeChunkMapper;
import com.notemind.knowledge.mapper.KnowledgeDocumentMapper;
import com.notemind.knowledge.model.ChunkSourceInfo;
import com.notemind.knowledge.model.TextChunker;
import com.notemind.framework.storage.StorageService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.tika.Tika;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * 文档解析与分块的后台任务。
 *
 * <p>单独成 Bean 而不是放在 KnowledgeDocumentService 里：{@code @Async} 依赖代理，
 * 同类内部调用不会走异步。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class DocumentIndexService {

    private static final int MAX_ERROR_LENGTH = 900;

    private final KnowledgeDocumentMapper documentMapper;
    private final KnowledgeChunkMapper chunkMapper;
    private final StorageService storageService;
    private final ObjectMapper objectMapper;

    @Async(KnowledgeAsyncConfig.EXECUTOR_NAME)
    public void process(Long documentId) {
        KnowledgeDocument document = documentMapper.selectById(documentId);
        if (document == null) {
            log.warn("文档不存在，跳过解析：{}", documentId);
            return;
        }
        markStatus(documentId, "processing", null);

        try {
            String text = parse(document);
            List<String> chunks = TextChunker.split(text);

            // 重新解析时先清掉旧块，避免新旧内容混在一起
            chunkMapper.delete(new LambdaQueryWrapper<KnowledgeChunk>()
                    .eq(KnowledgeChunk::getDocumentId, documentId));

            int index = 0;
            for (String content : chunks) {
                KnowledgeChunk chunk = new KnowledgeChunk();
                chunk.setUserId(document.getUserId());
                chunk.setDocumentId(documentId);
                chunk.setKnowledgeBaseId(document.getKnowledgeBaseId());
                chunk.setChunkIndex(index);
                chunk.setChunkContent(content);
                chunk.setChunkTokenCount(content.length());
                chunk.setSourceInfo(toJson(new ChunkSourceInfo(
                        "document", documentId, document.getNoteId(), document.getFileName(),
                        null, null, List.of(), index, null)));
                chunkMapper.insert(chunk);
                index++;
            }

            documentMapper.update(null, new LambdaUpdateWrapper<KnowledgeDocument>()
                    .eq(KnowledgeDocument::getId, documentId)
                    .set(KnowledgeDocument::getRawContent, text)
                    .set(KnowledgeDocument::getChunkStatus, "done")
                    .set(KnowledgeDocument::getChunkCount, chunks.size())
                    .set(KnowledgeDocument::getErrorMessage, null)
                    .set(KnowledgeDocument::getUpdatedAt, OffsetDateTime.now()));
            log.info("文档解析完成：id={} 分块={}", documentId, chunks.size());
        } catch (Exception e) {
            log.error("文档解析失败：id={}", documentId, e);
            markStatus(documentId, "failed", truncate(e.getMessage()));
        }
    }

    private String parse(KnowledgeDocument document) throws Exception {
        if (!StringUtils.hasText(document.getStoragePath())) {
            throw new IllegalStateException("文件不存在");
        }
        byte[] bytes = storageService.download(document.getStoragePath());
        try (InputStream input = new ByteArrayInputStream(bytes)) {
            return new Tika().parseToString(input);
        }
    }

    private void markStatus(Long documentId, String status, String errorMessage) {
        documentMapper.update(null, new LambdaUpdateWrapper<KnowledgeDocument>()
                .eq(KnowledgeDocument::getId, documentId)
                .set(KnowledgeDocument::getChunkStatus, status)
                .set(KnowledgeDocument::getErrorMessage, errorMessage)
                .set(KnowledgeDocument::getUpdatedAt, OffsetDateTime.now()));
    }

    private String toJson(ChunkSourceInfo sourceInfo) {
        try {
            return objectMapper.writeValueAsString(sourceInfo);
        } catch (JacksonException e) {
            log.warn("source_info 序列化失败，引用溯源将缺失", e);
            return null;
        }
    }

    private String truncate(String message) {
        if (!StringUtils.hasText(message)) {
            return "解析失败";
        }
        return message.length() <= MAX_ERROR_LENGTH ? message : message.substring(0, MAX_ERROR_LENGTH);
    }
}
