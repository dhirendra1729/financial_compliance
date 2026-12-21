package com.kfs.client;

import com.kfs.security.TenantContext;
import com.kfs.settings.LlmSettingsVaultService;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.springframework.beans.factory.ObjectProvider;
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
            ObjectProvider<LlmSettingsVaultService> vaultServiceProvider,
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
                .requestInterceptor((request, body, execution) -> {
                    String path = request.getURI().getPath();
                    if (path != null
                            && path.startsWith("/v1/internal/")
                            && !"/v1/internal/llm/test-connection".equals(path)) {
                        LlmSettingsVaultService vault = vaultServiceProvider.getIfAvailable();
                        if (vault != null && TenantContext.current() != null) {
                            LlmSettingsVaultService.DispatchBundle bundle = vault.resolveDispatchBundle();
                            try {
                                request.getHeaders().set("X-Kfs-Llm-Mode", bundle.mode());
                                if (LlmSettingsVaultService.MODE_BYOK.equals(bundle.mode())
                                        && bundle.decryptedKeyUtf8() != null) {
                                    if (bundle.providerDialect() != null) {
                                        request.getHeaders().set("X-Kfs-Byok-Dialect", bundle.providerDialect());
                                    }
                                    if (bundle.baseUrl() != null && !bundle.baseUrl().isBlank()) {
                                        request.getHeaders().set("X-Kfs-Byok-Base-Url", bundle.baseUrl());
                                    }
                                    if (bundle.modelId() != null && !bundle.modelId().isBlank()) {
                                        request.getHeaders().set("X-Kfs-Byok-Model", bundle.modelId());
                                    }
                                    request.getHeaders().set(
                                            "X-Kfs-Byok-Api-Key",
                                            new String(bundle.decryptedKeyUtf8(), StandardCharsets.UTF_8)
                                    );
                                }
                            } finally {
                                bundle.clearSecret();
                            }
                        } else {
                            request.getHeaders().set("X-Kfs-Llm-Mode", LlmSettingsVaultService.MODE_LOCAL);
                        }
                    }
                    return execution.execute(request, body);
                })
                .build();

        HttpServiceProxyFactory factory = HttpServiceProxyFactory
                .builderFor(RestClientAdapter.create(restClient))
                .build();
        return factory.createClient(PythonLlmClient.class);
    }
}

