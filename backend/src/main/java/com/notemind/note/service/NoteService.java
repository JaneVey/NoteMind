package com.notemind.note.service;

import com.notemind.note.dto.CreateNoteRequest;
import com.notemind.note.dto.MoveNoteRequest;
import com.notemind.note.dto.UpdateNoteRequest;
import com.notemind.note.vo.NoteLinkImpactVO;
import com.notemind.note.vo.NoteLinkVO;
import com.notemind.note.vo.NoteListItemVO;
import com.notemind.note.vo.NoteVO;

import java.util.List;

public interface NoteService {

    List<NoteListItemVO> list(Long userId, Long notebookId, Long folderId, String keyword);

    /** 最近编辑的笔记，供 AI 回答「记到笔记」时选择目标 */
    List<NoteListItemVO> recent(Long userId, int limit);

    NoteVO get(Long userId, Long id);

    NoteVO create(Long userId, CreateNoteRequest request);

    NoteVO update(Long userId, Long id, UpdateNoteRequest request);

    void delete(Long userId, Long id);

    NoteVO move(Long userId, Long id, MoveNoteRequest request);

    List<NoteLinkVO> links(Long userId, Long noteId);

    List<NoteLinkVO> backlinks(Long userId, Long noteId);

    /** 改名或移动前统计会被影响的源笔记与链接条数 */
    NoteLinkImpactVO linkImpact(Long userId, Long noteId);
}
