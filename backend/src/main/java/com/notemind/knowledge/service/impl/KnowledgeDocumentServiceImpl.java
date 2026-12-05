package com.notemind.knowledge.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;
import com.notemind.framework.storage.StorageService;
import com.notemind.knowledge.dto.UpdateDocumentRequest;
import com.notemind.knowledge.entity.KnowledgeBase;
import com.notemind.knowledge.entity.KnowledgeChunk;
import com.notemind.knowledge.entity.KnowledgeDocument;
import com.notemind.knowledge.mapper.KnowledgeBaseMapper;
import com.notemind.knowledge.mapper.KnowledgeChunkMapper;
import com.notemind.knowledge.mapper.KnowledgeDocumentMapper;
import com.notemind.knowledge.service.DocumentIndexService;
import com.notemind.knowledge.service.KnowledgeDocumentService;
import com.notemind.knowledge.vo.KnowledgeDocumentDetailVO;
import com.notemind.knowledge.vo.KnowledgeDocumentVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;

@Slf4j
@Service
@RequiredArgsConstructor
public class KnowledgeDocumentServiceImpl implements KnowledgeDocumentService {

    /** 第一版只支持这几种；Tika 能解析更多，但先按范围决策收窄 */
    private static final Set<String> ALLOWED_EXTENSIONS = Set.of("pdf", "docx", "md", "markdown", "txt");

    private final KnowledgeDocumentMapper documentMapper;
    private final KnowledgeChunkMapper chunkMapper;
    private final KnowledgeBaseMapper knowledgeBaseMapper;
    private final StorageService storageService;
    private final DocumentIndexService indexService;

    @Override
    public List<KnowledgeDocumentVO> list(Long userId, Long knowledgeBaseId) {
        requireBase(userId, knowledgeBaseId);
        return documentMapper.selectVoList(userId, knowledgeBaseId);
    }

    @Override
    public KnowledgeDocumentVO upload(Long userId, Long knowledgeBaseId, MultipartFile file, String onDuplicate) {
        requireBase(userId, knowledgeBaseId);
        if (file == null || file.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "文件不能为空");
        }

        String fileName = baseName(file.getOriginalFilename());
        String extension = extensionOf(fileName);
        if (!ALLOWED_EXTENSIONS.contains(extension)) {
            throw new BusinessException(ErrorCode.DOCUMENT_UNSUPPORTED_TYPE,
                    "仅支持 PDF / Word / Markdown / 纯文本");
        }

        KnowledgeDocument duplicated = findDuplicate(userId, knowledgeBaseId, fileName);
        if (duplicated != null) {
            switch (onDuplicate == null ? "reject" : onDuplicate.toLowerCase()) {
                case "replace" -> removeOwned(userId, duplicated);
                case "keep" -> {
                    // 保留两份：跳过重名检查
                }
                default -> throw new BusinessException(ErrorCode.DOCUMENT_NAME_EXISTS);
            }
        }

        String storagePath = storageService.uploadFile(
                file, "private/knowledge/" + userId + "/" + knowledgeBaseId, extension);

        KnowledgeDocument document = new KnowledgeDocument();
        document.setUserId(userId);
        document.setKnowledgeBaseId(knowledgeBaseId);
        document.setFileName(fileName);
        document.setFileType(extension);
        document.setFileSize(file.getSize());
        document.setStoragePath(storagePath);
        document.setChunkStatus("pending");
        document.setChunkCount(0);
        document.setImportedAt(OffsetDateTime.now());
        documentMapper.insert(document);

        // 上传接口不包事务：异步任务要能看到这条记录
        indexService.process(document.getId());
        return toVO(document);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public KnowledgeDocumentVO update(Long userId, Long documentId, UpdateDocumentRequest request) {
        KnowledgeDocument document = requireOwned(userId, documentId);

        Long targetBaseId = request.getKnowledgeBaseId() != null
                ? request.getKnowledgeBaseId()
                : document.getKnowledgeBaseId();
        boolean moving = !targetBaseId.equals(document.getKnowledgeBaseId());
        if (moving) {
            requireBase(userId, targetBaseId);
        }

        String fileName = request.getFileName() != null
                ? baseName(request.getFileName().trim())
                : document.getFileName();
        if (fileName.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "文件名不能为空");
        }

        if (moving || !fileName.equals(document.getFileName())) {
            Long duplicated = documentMapper.selectCount(new LambdaQueryWrapper<KnowledgeDocument>()
                    .eq(KnowledgeDocument::getUserId, userId)
                    .eq(KnowledgeDocument::getKnowledgeBaseId, targetBaseId)
                    .eq(KnowledgeDocument::getFileName, fileName)
                    .ne(KnowledgeDocument::getId, documentId));
            if (duplicated != null && duplicated > 0) {
                throw new BusinessException(ErrorCode.DOCUMENT_NAME_EXISTS);
            }
        }

        OffsetDateTime now = OffsetDateTime.now();
        LambdaUpdateWrapper<KnowledgeDocument> wrapper = new LambdaUpdateWrapper<KnowledgeDocument>()
                .eq(KnowledgeDocument::getId, documentId)
                .eq(KnowledgeDocument::getUserId, userId);
        if (request.getFileName() != null) {
            wrapper.set(KnowledgeDocument::getFileName, fileName);
            document.setFileName(fileName);
        }
        if (request.getTags() != null) {
            // 空串是"清空标签"的显式表达
            String tags = request.getTags().isBlank() ? null : request.getTags().trim();
            wrapper.set(KnowledgeDocument::getTags, tags);
            document.setTags(tags);
        }
        if (moving) {
            wrapper.set(KnowledgeDocument::getKnowledgeBaseId, targetBaseId);
            document.setKnowledgeBaseId(targetBaseId);
        }
        wrapper.set(KnowledgeDocument::getUpdatedAt, now);
        documentMapper.update(null, wrapper);
        document.setUpdatedAt(now);

        if (moving) {
            // 知识块冗余了 knowledge_base_id，移动时要一起改，否则按知识库检索会漏
            chunkMapper.update(null, new LambdaUpdateWrapper<KnowledgeChunk>()
                    .eq(KnowledgeChunk::getDocumentId, documentId)
                    .set(KnowledgeChunk::getKnowledgeBaseId, targetBaseId));
        }
        // 复用开头查出的实体组装响应：省掉一次查询，excerpt 也取自同一份 rawContent
        return toVO(document);
    }

    @Override
    public KnowledgeDocumentDetailVO detail(Long userId, Long documentId) {
        KnowledgeDocument document = requireOwned(userId, documentId);

        KnowledgeDocumentDetailVO vo = new KnowledgeDocumentDetailVO();
        copyToVO(document, vo);
        vo.setRawContent(document.getRawContent());
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void delete(Long userId, Long documentId) {
        removeOwned(userId, requireOwned(userId, documentId));
    }

    @Override
    public void reparse(Long userId, Long documentId) {
        requireOwned(userId, documentId);
        indexService.process(documentId);
    }

    private KnowledgeDocument findDuplicate(Long userId, Long knowledgeBaseId, String fileName) {
        return documentMapper.selectOne(new LambdaQueryWrapper<KnowledgeDocument>()
                .eq(KnowledgeDocument::getUserId, userId)
                .eq(KnowledgeDocument::getKnowledgeBaseId, knowledgeBaseId)
                .eq(KnowledgeDocument::getFileName, fileName)
                .orderByDesc(KnowledgeDocument::getId)
                .last("LIMIT 1"));
    }

    /** 删除文档本体：知识块硬删、文档软删、对象存储里的文件一并删掉 */
    private void removeOwned(Long userId, KnowledgeDocument document) {
        chunkMapper.delete(new LambdaQueryWrapper<KnowledgeChunk>()
                .eq(KnowledgeChunk::getUserId, userId)
                .eq(KnowledgeChunk::getDocumentId, document.getId()));
        documentMapper.deleteById(document.getId());

        if (StringUtils.hasText(document.getStoragePath())) {
            storageService.delete(document.getStoragePath());
        }
    }

    private KnowledgeBase requireBase(Long userId, Long knowledgeBaseId) {
        KnowledgeBase base = knowledgeBaseMapper.selectOne(new LambdaQueryWrapper<KnowledgeBase>()
                .eq(KnowledgeBase::getId, knowledgeBaseId)
                .eq(KnowledgeBase::getUserId, userId));
        if (base == null) {
            throw new BusinessException(ErrorCode.KNOWLEDGE_BASE_NOT_FOUND);
        }
        return base;
    }

    private KnowledgeDocument requireOwned(Long userId, Long documentId) {
        KnowledgeDocument document = documentMapper.selectOne(new LambdaQueryWrapper<KnowledgeDocument>()
                .eq(KnowledgeDocument::getId, documentId)
                .eq(KnowledgeDocument::getUserId, userId));
        if (document == null) {
            throw new BusinessException(ErrorCode.DOCUMENT_NOT_FOUND);
        }
        return document;
    }

    private String baseName(String originalName) {
        if (!StringUtils.hasText(originalName)) {
            return "未命名文件";
        }
        int slash = Math.max(originalName.lastIndexOf('/'), originalName.lastIndexOf('\\'));
        return slash < 0 ? originalName : originalName.substring(slash + 1);
    }

    private String extensionOf(String fileName) {
        int dot = fileName.lastIndexOf('.');
        return dot < 0 ? "" : fileName.substring(dot + 1).toLowerCase();
    }

    private KnowledgeDocumentVO toVO(KnowledgeDocument document) {
        KnowledgeDocumentVO vo = new KnowledgeDocumentVO();
        copyToVO(document, vo);
        return vo;
    }

    private void copyToVO(KnowledgeDocument document, KnowledgeDocumentVO vo) {
        vo.setId(document.getId());
        vo.setKnowledgeBaseId(document.getKnowledgeBaseId());
        vo.setUserId(document.getUserId());
        vo.setFileName(document.getFileName());
        vo.setFileType(document.getFileType());
        vo.setFileSize(document.getFileSize());
        vo.setChunkStatus(document.getChunkStatus());
        vo.setChunkCount(document.getChunkCount());
        vo.setTags(document.getTags());
        // 列表 SQL 用 LEFT(raw_content, 140)，单条更新也要带回同样的缩略图
        vo.setExcerpt(excerptOf(document.getRawContent()));
        vo.setErrorMessage(document.getErrorMessage());
        vo.setImportedAt(document.getImportedAt());
        vo.setCreatedAt(document.getCreatedAt());
        vo.setUpdatedAt(document.getUpdatedAt());
    }

    private String excerptOf(String rawContent) {
        if (rawContent == null || rawContent.isEmpty()) {
            return null;
        }
        return rawContent.length() <= 140 ? rawContent : rawContent.substring(0, 140);
    }
}
