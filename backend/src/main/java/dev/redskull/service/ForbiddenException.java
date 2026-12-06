package dev.redskull.service;

/** The signed-in user may not do this (role, or a feature switched off on the server). Answered with 403. */
public class ForbiddenException extends RuntimeException {
	public ForbiddenException(String message) {
		super(message);
	}
}
