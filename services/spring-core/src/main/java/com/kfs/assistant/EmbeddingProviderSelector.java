package com.kfs.assistant;

import jakarta.annotation.PostConstruct;
import java.util.Locale;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Selects the active {@link TextEmbeddingProvider} and enforces air-gap policy.
 * Hard-rejects any non-local embedding mode when {@code COMPLIANCE_LLM_MODE=AIRGAPPED}.
 */
@Component
public class EmbeddingProviderSelector {

    private static final Set<String> LOCAL_PROVIDER_IDS = Set.of(
            "local",
            "local-hash",
            DeterministicTextEmbedder.PROVIDER_ID
    );

    private final TextEmbeddingProvider defaultProvider;
    private final String configuredProvider;
    private final String llmMode;

    public EmbeddingProviderSelector(
            TextEmbeddingProvider defaultProvider,
            @Value("${kfs.assistant.embedding-provider:" + DeterministicTextEmbedder.PROVIDER_ID + "}")
            String configuredProvider,
            @Value("${COMPLIANCE_LLM_MODE:${kfs.llm.mode:LOCAL_OLLAMA}}")
            String llmMode
    ) {
        this.defaultProvider = defaultProvider;
        this.configuredProvider = configuredProvider;
        this.llmMode = llmMode;
    }

    @PostConstruct
    public void validateConfiguration() {
        select();
    }

    public TextEmbeddingProvider select() {
        String requested = (configuredProvider == null || configuredProvider.isBlank())
                ? DeterministicTextEmbedder.PROVIDER_ID
                : configuredProvider.trim().toLowerCase(Locale.ROOT);
        if (LOCAL_PROVIDER_IDS.contains(requested)) {
            return defaultProvider;
        }
        String mode = llmMode == null ? "" : llmMode.trim();
        if ("AIRGAPPED".equalsIgnoreCase(mode)) {
            throw new IllegalStateException(
                    "External embedding provider '" + configuredProvider
                            + "' is forbidden when COMPLIANCE_LLM_MODE=AIRGAPPED"
            );
        }
        throw new IllegalArgumentException(
                "Unsupported embedding provider '" + configuredProvider
                        + "'. Only '" + DeterministicTextEmbedder.PROVIDER_ID + "' is available."
        );
    }
}
