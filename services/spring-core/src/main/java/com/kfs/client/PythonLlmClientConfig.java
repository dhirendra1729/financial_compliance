package com.kfs.client;

import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.support.RestClientAdapter;
import org.springframework.web.service.invoker.HttpServiceProxyFactory;

@Configuration
public class PythonLlmClientConfig {

    @Bean
    public PythonLlmClient pythonLlmClient(
            RestClient.Builder builder,
            @Value("${kfs.python-llm.base-url}") String baseUrl,
            @Value("${kfs.python-llm.internal-token}") String internalToken,
            @Value("${kfs.python-llm.connect-timeout-seconds:2}") long connectTimeoutSeconds,
            @Value("${kfs.python-llm.read-timeout-seconds:120}") long readTimeoutSeconds
    ) {
        HttpClient jdkHttpClient = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(connectTimeoutSeconds))
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(jdkHttpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(readTimeoutSeconds));

        RestClient restClient = builder
                .baseUrl(baseUrl)
                .requestFactory(requestFactory)
                .defaultHeader("X-Internal-Service-Token", internalToken)
                .build();

        HttpServiceProxyFactory factory = HttpServiceProxyFactory
                .builderFor(RestClientAdapter.create(restClient))
                .build();
        return factory.createClient(PythonLlmClient.class);
    }
}

