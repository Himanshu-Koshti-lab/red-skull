package dev.redskull.api;

import dev.redskull.dto.Dtos.ErrorResponse;
import dev.redskull.service.ForbiddenException;
import dev.redskull.service.NotFoundException;
import io.fabric8.kubernetes.client.KubernetesClientException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class ApiExceptionHandler {

	@ExceptionHandler(NotFoundException.class)
	public ResponseEntity<ErrorResponse> notFound(NotFoundException e) {
		return ResponseEntity.status(HttpStatus.NOT_FOUND).body(new ErrorResponse("not_found", e.getMessage()));
	}

	@ExceptionHandler(ForbiddenException.class)
	public ResponseEntity<ErrorResponse> forbidden(ForbiddenException e) {
		return ResponseEntity.status(HttpStatus.FORBIDDEN).body(new ErrorResponse("forbidden", e.getMessage()));
	}

	@ExceptionHandler(IllegalArgumentException.class)
	public ResponseEntity<ErrorResponse> badRequest(IllegalArgumentException e) {
		return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(new ErrorResponse("bad_request", e.getMessage()));
	}

	@ExceptionHandler(KubernetesClientException.class)
	public ResponseEntity<ErrorResponse> kube(KubernetesClientException e) {
		int code = e.getCode();
		HttpStatus status = switch (code) {
			case 401, 403 -> HttpStatus.FORBIDDEN;
			case 404 -> HttpStatus.NOT_FOUND;
			case 400 -> HttpStatus.BAD_REQUEST;
			default -> HttpStatus.BAD_GATEWAY;
		};
		String msg = e.getStatus() != null && e.getStatus().getMessage() != null ? e.getStatus().getMessage()
				: e.getMessage();
		return ResponseEntity.status(status).body(new ErrorResponse("kubernetes", msg));
	}
}
