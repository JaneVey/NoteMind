package com.notemind.note.vo;

import lombok.Data;

import java.time.OffsetDateTime;

/** 笔记图片列表项：`name` 就是正文里 `![[名字]]` 用的那个名字 */
@Data
public class NoteImageVO {

    private Long id;

    private String name;

    private String url;

    private String hash;

    private Long size;

    private OffsetDateTime createdAt;
}
