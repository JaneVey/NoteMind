package com.notemind.note.vo;

import lombok.Data;

import java.util.List;

/** 改名或移动前的双链影响面，用于「是否更新内部链接」弹窗 */
@Data
public class NoteLinkImpactVO {

    /** 受影响的源笔记数 */
    private int sourceCount;

    /** 实际链接条数（同一篇里多次引用会分别计数） */
    private int linkCount;

    /** 受影响的源笔记 id，前端可据此刷新当前打开的笔记 */
    private List<Long> sourceNoteIds;
}
