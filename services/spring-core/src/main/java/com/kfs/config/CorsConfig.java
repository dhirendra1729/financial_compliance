package com.kfs.config;

import org.springframework.context.annotation.Configuration;

/**
 * CORS is enforced centrally via SecurityConfig's CorsConfigurationSource
 * driven by kfs.auth.allowed-origins so preflight OPTIONS and Bearer Authorization
 * headers are validated consistently within the Spring Security filter chain.
 */
@Configuration
public class CorsConfig {
}
