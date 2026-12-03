package com.kfs.engine.ast;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import dev.cel.common.CelAbstractSyntaxTree;
import dev.cel.common.CelValidationException;
import dev.cel.common.CelValidationResult;
import dev.cel.common.types.ListType;
import dev.cel.common.types.MapType;
import dev.cel.common.types.SimpleType;
import dev.cel.compiler.CelCompiler;
import dev.cel.compiler.CelCompilerFactory;
import dev.cel.parser.CelStandardMacro;
import dev.cel.runtime.CelEvaluationException;
import dev.cel.runtime.CelRuntime;
import dev.cel.runtime.CelRuntimeFactory;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Sandboxed non-decimal CEL leaf evaluator (dev.cel:cel:0.15.0) with HAS macro only.
 * Non-Turing-complete, no reflection, cached immutable CelRuntime.Program instances.
 */
@Component
public class CelLeafEvaluator {

    private final CelCompiler compiler;
    private final CelRuntime runtime;
    private final Cache<String, CelRuntime.Program> programCache;

    public CelLeafEvaluator() {
        this.compiler = CelCompilerFactory.standardCelCompilerBuilder()
                .setStandardMacros(CelStandardMacro.HAS)
                .addVar("facts", MapType.create(SimpleType.STRING, SimpleType.DYN))
                .addVar("company_type", SimpleType.STRING)
                .addVar("target_state", SimpleType.STRING)
                .addVar("operating_states", ListType.create(SimpleType.STRING))
                .setResultType(SimpleType.BOOL)
                .build();
        this.runtime = CelRuntimeFactory.plannerRuntimeBuilder().build();
        this.programCache = Caffeine.newBuilder()
                .maximumSize(5_000)
                .expireAfterAccess(Duration.ofHours(1))
                .build();
    }

    public void validateExpression(String expression) throws CelValidationException {
        CelValidationResult result = compiler.compile(expression);
        result.getAst();
    }

    public boolean evaluate(String expression, EvaluationContext ctx)
            throws CelValidationException, CelEvaluationException {
        CelRuntime.Program program = programCache.get(expression, expr -> {
            try {
                CelAbstractSyntaxTree ast = compiler.compile(expr).getAst();
                return runtime.createProgram(ast);
            } catch (CelValidationException | CelEvaluationException ex) {
                throw new IllegalArgumentException("Invalid CEL expression: " + ex.getMessage(), ex);
            }
        });
        Map<String, Object> bindings = Map.of(
                "facts", ctx.facts() != null ? ctx.facts() : Map.of(),
                "company_type", ctx.companyType() != null ? ctx.companyType() : "",
                "target_state", ctx.targetState() != null ? ctx.targetState() : "",
                "operating_states", ctx.operatingStates() != null ? ctx.operatingStates() : List.of()
        );
        Object out = program.eval(bindings);
        return Boolean.TRUE.equals(out);
    }
}

