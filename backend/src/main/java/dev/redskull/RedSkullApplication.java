package dev.redskull;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class RedSkullApplication {

	public static void main(String[] args) {
		SpringApplication.run(RedSkullApplication.class, args);
	}
}
