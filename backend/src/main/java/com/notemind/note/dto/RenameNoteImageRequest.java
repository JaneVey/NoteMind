package com.notemind.note.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class RenameNoteImageRequest {

    @NotBlank(message = "图片名不能为空")
    @Size(max = 200, message = "图片名过长")
    private String name;
}
