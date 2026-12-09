CREATE TABLE "api_quota_usage" (
	"provider" varchar(32) NOT NULL,
	"quota_date" date NOT NULL,
	"units" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "api_quota_usage_provider_quota_date_pk" PRIMARY KEY("provider","quota_date")
);
