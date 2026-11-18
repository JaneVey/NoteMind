package com.notemind.knowledge.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.notemind.common.exception.BusinessException;
import com.notemind.common.exception.ErrorCode;
import com.notemind.knowledge.dto.SaveKnowledgeBaseRequest;
import com.notemind.knowledge.dto.UpdateKnowledgeBaseRequest;
import com.notemind.knowledge.entity.KnowledgeBase;
import com.notemind.knowledge.entity.KnowledgeChunk;
import com.notemind.knowledge.entity.KnowledgeDocument;
import com.notemind.knowledge.mapper.KnowledgeBaseMapper;
import com.notemind.knowledge.mapper.KnowledgeChunkMapper;
import com.notemind.knowledge.mapper.KnowledgeDocumentMapper;
import com.notemind.knowledge.service.KnowledgeBaseService;
import com.notemind.knowledge.vo.KnowledgeBaseVO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.util.List;

@Service
@RequiredArgsConstructor
public class KnowledgeBaseServiceImpl implements KnowledgeBaseService {

    private final KnowledgeBaseMapper knowledgeBaseMapper;
    private final KnowledgeDocumentMapper documentMapper;
    private final KnowledgeChunkMapper chunkMapper;

    @Override
    public List<KnowledgeBaseVO> list(Long userId) {
        return knowledgeBaseMapper.selectVoList(userId);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public KnowledgeBaseVO create(Long userId, SaveKnowledgeBaseRequest request) {
        KnowledgeBase base = new KnowledgeBase();
        base.setUserId(userId);
        base.setName(request.getName().trim());
        base.setDescription(request.getDescription());
        // 数据库虽然有默认值，但 insert 后实体不会回填，创建响应就会带 null
        base.setIcon(StringUtils.hasText(request.getIcon()) ? request.getIcon() : "📚");
        base.setSortOrder(request.getSortOrder() == null ? 0 : request.getSortOrder());
        knowledgeBaseMapper.insert(base);

        KnowledgeBaseVO vo = toVO(base);
        vo.setDocumentCount(0);
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public KnowledgeBaseVO update(Long userId, Long id, UpdateKnowledgeBaseRequest request) {
        requireOwned(userId, id);

        LambdaUpdateWrapper<KnowledgeBase> wrapper = new LambdaUpdateWrapper<KnowledgeBase>()
                .eq(KnowledgeBase::getId, id)
                .eq(KnowledgeBase::getUserId, userId);
        boolean changed = false;

        if (request.getName() != null) {
            if (request.getName().isBlank()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "知识库名称不能为空");
            }
            wrapper.set(KnowledgeBase::getName, request.getName().trim());
            changed = true;
        }
        if (request.getDescription() != null) {
            // 空串是"清空"的显式表达；PATCH 里 null 代表不修改
            wrapper.set(KnowledgeBase::getDescription,
                    request.getDescription().isBlank() ? null : request.getDescription());
            changed = true;
        }
        if (request.getIcon() != null) {
            wrapper.set(KnowledgeBase::getIcon, request.getIcon());
            changed = true;
        }
        if (request.getSortOrder() != null) {
            wrapper.set(KnowledgeBase::getSortOrder, request.getSortOrder());
            changed = true;
        }
        if (changed) {
            wrapper.set(KnowledgeBase::getUpdatedAt, OffsetDateTime.now());
            knowledgeBaseMapper.update(null, wrapper);
        }

        KnowledgeBase updated = requireOwned(userId, id);
        KnowledgeBaseVO vo = toVO(updated);
        vo.setDocumentCount(countDocuments(userId, id).intValue());
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void delete(Long userId, Long id, boolean force) {
        requireOwned(userId, id);

        Long documentCount = countDocuments(userId, id);
        if (!force && documentCount > 0) {
            throw new BusinessException(ErrorCode.KNOWLEDGE_BASE_NOT_EMPTY,
                    "知识库下还有 " + documentCount + " 个文档");
        }

        if (force && documentCount > 0) {
            List<Long> documentIds = documentMapper.selectList(new LambdaQueryWrapper<KnowledgeDocument>()
                            .select(KnowledgeDocument::getId)
                            .eq(KnowledgeDocument::getUserId, userId)
                            .eq(KnowledgeDocument::getKnowledgeBaseId, id))
                    .stream().map(KnowledgeDocument::getId).toList();
            if (!documentIds.isEmpty()) {
                // 知识块是派生数据，硬删；文档是软删
                chunkMapper.delete(new LambdaQueryWrapper<KnowledgeChunk>()
                        .eq(KnowledgeChunk::getUserId, userId)
                        .in(KnowledgeChunk::getDocumentId, documentIds));
                documentMapper.delete(new LambdaQueryWrapper<KnowledgeDocument>()
                        .eq(KnowledgeDocument::getUserId, userId)
                        .eq(KnowledgeDocument::getKnowledgeBaseId, id));
            }
        }
        knowledgeBaseMapper.deleteById(id);
    }

    private KnowledgeBase requireOwned(Long userId, Long id) {
        KnowledgeBase base = knowledgeBaseMapper.selectOne(new LambdaQueryWrapper<KnowledgeBase>()
                .eq(KnowledgeBase::getId, id)
                .eq(KnowledgeBase::getUserId, userId));
        if (base == null) {
            throw new BusinessException(ErrorCode.KNOWLEDGE_BASE_NOT_FOUND);
        }
        return base;
    }

    private Long countDocuments(Long userId, Long knowledgeBaseId) {
        return documentMapper.selectCount(new LambdaQueryWrapper<KnowledgeDocument>()
                .eq(KnowledgeDocument::getUserId, userId)
                .eq(KnowledgeDocument::getKnowledgeBaseId, knowledgeBaseId));
    }

    private KnowledgeBaseVO toVO(KnowledgeBase base) {
        KnowledgeBaseVO vo = new KnowledgeBaseVO();
        vo.setId(base.getId());
        vo.setUserId(base.getUserId());
        vo.setName(base.getName());
        vo.setDescription(base.getDescription());
        vo.setIcon(base.getIcon());
        vo.setSortOrder(base.getSortOrder());
        vo.setCreatedAt(base.getCreatedAt());
        vo.setUpdatedAt(base.getUpdatedAt());
        return vo;
    }
}
