package com.notemind.framework.storage;

import lombok.AllArgsConstructor;
import lombok.Data;

/** 图片目录前缀，前端拼 `![[文件名]]` 的可访问地址时用 */
@Data
@AllArgsConstructor
public class FileBaseVO {

    private String base;
}
