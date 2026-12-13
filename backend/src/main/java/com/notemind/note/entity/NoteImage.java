package com.notemind.note.entity;

import com.baomidou.mybatisplus.annotation.FieldFill;
import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.OffsetDateTime;

/**
 * 笔记图片。
 *
 * <p>笔记用 `![[文件名]]` 引用，文件名在同一用户下唯一；`contentHash` 用于粘贴去重
 * —— 同一张图只存一份，重复粘贴直接复用已有名字。
 */
@Data
@TableName("note_image")
public class NoteImage {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long userId;

    private String fileName;

    private String objectKey;

    private String contentHash;

    private Long sizeBytes;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;
}
