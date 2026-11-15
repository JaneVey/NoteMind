package com.notemind.ai.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class UpdateFavoriteRequest {

    @NotNull(message = "favorite 不能为空")
    private Boolean favorite;
}
