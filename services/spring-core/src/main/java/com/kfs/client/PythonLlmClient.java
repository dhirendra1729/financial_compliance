package com.kfs.client;

import java.util.Map;
import org.springframework.web.service.annotation.GetExchange;
import org.springframework.web.service.annotation.HttpExchange;

@HttpExchange
public interface PythonLlmClient {

    @GetExchange("/v1/health")
    Map<String, String> health();
}

