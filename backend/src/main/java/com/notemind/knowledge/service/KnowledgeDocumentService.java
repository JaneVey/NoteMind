package com.notemind.knowledge.service;

import com.notemind.knowledge.dto.UpdateDocumentRequest;
import com.notemind.knowledge.vo.KnowledgeDocumentDetailVO;
import com.notemind.knowledge.vo.KnowledgeDocumentVO;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

public interface KnowledgeDocumentService {

    List<KnowledgeDocumentVO> list(Long userId, Long knowledgeBaseId);

    /**
     * 上传后立即返回，解析与分块在后台进行。
     *
     * @param onDuplicate 同名文件处理：reject 拒绝 / replace 替换旧文件 / keep 保留两份
     */
    KnowledgeDocumentVO upload(Long userId, Long knowledgeBaseId, MultipartFile file, String onDuplicate);

    KnowledgeDocumentDetailVO detail(Long userId, Long documentId);

    /** 局部更新：重命名、改标签、移动到其他知识库 */
    KnowledgeDocumentVO update(Long userId, Long documentId, UpdateDocumentRequest request);

    void delete(Long userId, Long documentId);

    /** 重新解析：清掉旧知识块后重新走一遍解析流程 */
    void reparse(Long userId, Long documentId);
}
