CREATE TABLE "cities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country_code" text NOT NULL,
	"region_id" uuid,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cities_text_chk" CHECK (char_length("cities"."name") BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE TABLE "countries" (
	"code" text PRIMARY KEY NOT NULL,
	"alpha3" text NOT NULL,
	"name" text NOT NULL,
	"nationality" text NOT NULL,
	"phone_code" text,
	"currency_code" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "countries_code_chk" CHECK ("countries"."code" ~ '^[A-Z]{2}$' AND "countries"."alpha3" ~ '^[A-Z]{3}$'),
	CONSTRAINT "countries_text_chk" CHECK (char_length("countries"."name") BETWEEN 1 AND 80 AND char_length("countries"."nationality") BETWEEN 1 AND 60),
	CONSTRAINT "countries_phone_chk" CHECK ("countries"."phone_code" IS NULL OR "countries"."phone_code" ~ '^[0-9]{1,4}$'),
	CONSTRAINT "countries_currency_chk" CHECK ("countries"."currency_code" IS NULL OR "countries"."currency_code" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "regions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country_code" text NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regions_text_chk" CHECK (char_length("regions"."name") BETWEEN 1 AND 80 AND ("regions"."code" IS NULL OR char_length("regions"."code") <= 10))
);
--> statement-breakpoint
CREATE TABLE "towns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"city_id" uuid NOT NULL,
	"name" text NOT NULL,
	"postal_code" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "towns_text_chk" CHECK (char_length("towns"."name") BETWEEN 1 AND 80 AND ("towns"."postal_code" IS NULL OR char_length("towns"."postal_code") <= 12))
);
--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "towns" ADD CONSTRAINT "towns_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cities_name_uidx" ON "cities" USING btree ("country_code",coalesce("region_id"::text, ''),lower("name"));--> statement-breakpoint
CREATE INDEX "cities_country_idx" ON "cities" USING btree ("country_code","name");--> statement-breakpoint
CREATE INDEX "cities_region_idx" ON "cities" USING btree ("region_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "countries_alpha3_uidx" ON "countries" USING btree ("alpha3");--> statement-breakpoint
CREATE UNIQUE INDEX "countries_name_uidx" ON "countries" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "regions_name_uidx" ON "regions" USING btree ("country_code",lower("name"));--> statement-breakpoint
CREATE INDEX "regions_country_idx" ON "regions" USING btree ("country_code","name");--> statement-breakpoint
CREATE UNIQUE INDEX "towns_name_uidx" ON "towns" USING btree ("city_id",lower("name"));--> statement-breakpoint
CREATE INDEX "towns_city_idx" ON "towns" USING btree ("city_id","name");
-- Reference data: the countries a Kenyan business most often deals with, and Kenya's 47 counties. Everything else is added under Settings, Places.
INSERT INTO "countries" ("code","alpha3","name","nationality","phone_code","currency_code") VALUES
('KE','KEN','Kenya','Kenyan','254','KES'),
('UG','UGA','Uganda','Ugandan','256','UGX'),
('TZ','TZA','Tanzania','Tanzanian','255','TZS'),
('RW','RWA','Rwanda','Rwandan','250','RWF'),
('BI','BDI','Burundi','Burundian','257','BIF'),
('SS','SSD','South Sudan','South Sudanese','211','SSP'),
('SD','SDN','Sudan','Sudanese','249','SDG'),
('ET','ETH','Ethiopia','Ethiopian','251','ETB'),
('SO','SOM','Somalia','Somali','252','SOS'),
('DJ','DJI','Djibouti','Djiboutian','253','DJF'),
('ER','ERI','Eritrea','Eritrean','291','ERN'),
('CD','COD','Democratic Republic of the Congo','Congolese','243','CDF'),
('CG','COG','Republic of the Congo','Congolese','242','XAF'),
('ZM','ZMB','Zambia','Zambian','260','ZMW'),
('MW','MWI','Malawi','Malawian','265','MWK'),
('MZ','MOZ','Mozambique','Mozambican','258','MZN'),
('ZW','ZWE','Zimbabwe','Zimbabwean','263','ZWL'),
('BW','BWA','Botswana','Motswana','267','BWP'),
('NA','NAM','Namibia','Namibian','264','NAD'),
('ZA','ZAF','South Africa','South African','27','ZAR'),
('AO','AGO','Angola','Angolan','244','AOA'),
('MG','MDG','Madagascar','Malagasy','261','MGA'),
('MU','MUS','Mauritius','Mauritian','230','MUR'),
('SC','SYC','Seychelles','Seychellois','248','SCR'),
('EG','EGY','Egypt','Egyptian','20','EGP'),
('MA','MAR','Morocco','Moroccan','212','MAD'),
('DZ','DZA','Algeria','Algerian','213','DZD'),
('TN','TUN','Tunisia','Tunisian','216','TND'),
('LY','LBY','Libya','Libyan','218','LYD'),
('NG','NGA','Nigeria','Nigerian','234','NGN'),
('GH','GHA','Ghana','Ghanaian','233','GHS'),
('SN','SEN','Senegal','Senegalese','221','XOF'),
('CI','CIV','Ivory Coast','Ivorian','225','XOF'),
('CM','CMR','Cameroon','Cameroonian','237','XAF'),
('GB','GBR','United Kingdom','British','44','GBP'),
('IE','IRL','Ireland','Irish','353','EUR'),
('FR','FRA','France','French','33','EUR'),
('DE','DEU','Germany','German','49','EUR'),
('IT','ITA','Italy','Italian','39','EUR'),
('ES','ESP','Spain','Spanish','34','EUR'),
('NL','NLD','Netherlands','Dutch','31','EUR'),
('BE','BEL','Belgium','Belgian','32','EUR'),
('PT','PRT','Portugal','Portuguese','351','EUR'),
('CH','CHE','Switzerland','Swiss','41','CHF'),
('SE','SWE','Sweden','Swedish','46','SEK'),
('NO','NOR','Norway','Norwegian','47','NOK'),
('DK','DNK','Denmark','Danish','45','DKK'),
('TR','TUR','Turkey','Turkish','90','TRY'),
('US','USA','United States','American','1','USD'),
('CA','CAN','Canada','Canadian','1','CAD'),
('BR','BRA','Brazil','Brazilian','55','BRL'),
('MX','MEX','Mexico','Mexican','52','MXN'),
('AE','ARE','United Arab Emirates','Emirati','971','AED'),
('SA','SAU','Saudi Arabia','Saudi','966','SAR'),
('QA','QAT','Qatar','Qatari','974','QAR'),
('IN','IND','India','Indian','91','INR'),
('PK','PAK','Pakistan','Pakistani','92','PKR'),
('BD','BGD','Bangladesh','Bangladeshi','880','BDT'),
('LK','LKA','Sri Lanka','Sri Lankan','94','LKR'),
('CN','CHN','China','Chinese','86','CNY'),
('JP','JPN','Japan','Japanese','81','JPY'),
('KR','KOR','South Korea','South Korean','82','KRW'),
('SG','SGP','Singapore','Singaporean','65','SGD'),
('MY','MYS','Malaysia','Malaysian','60','MYR'),
('TH','THA','Thailand','Thai','66','THB'),
('VN','VNM','Vietnam','Vietnamese','84','VND'),
('ID','IDN','Indonesia','Indonesian','62','IDR'),
('AU','AUS','Australia','Australian','61','AUD'),
('NZ','NZL','New Zealand','New Zealander','64','NZD')
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "regions" ("country_code","code","name") VALUES
('KE','1','Mombasa'),
('KE','2','Kwale'),
('KE','3','Kilifi'),
('KE','4','Tana River'),
('KE','5','Lamu'),
('KE','6','Taita-Taveta'),
('KE','7','Garissa'),
('KE','8','Wajir'),
('KE','9','Mandera'),
('KE','10','Marsabit'),
('KE','11','Isiolo'),
('KE','12','Meru'),
('KE','13','Tharaka-Nithi'),
('KE','14','Embu'),
('KE','15','Kitui'),
('KE','16','Machakos'),
('KE','17','Makueni'),
('KE','18','Nyandarua'),
('KE','19','Nyeri'),
('KE','20','Kirinyaga'),
('KE','21','Murang''a'),
('KE','22','Kiambu'),
('KE','23','Turkana'),
('KE','24','West Pokot'),
('KE','25','Samburu'),
('KE','26','Trans Nzoia'),
('KE','27','Uasin Gishu'),
('KE','28','Elgeyo-Marakwet'),
('KE','29','Nandi'),
('KE','30','Baringo'),
('KE','31','Laikipia'),
('KE','32','Nakuru'),
('KE','33','Narok'),
('KE','34','Kajiado'),
('KE','35','Kericho'),
('KE','36','Bomet'),
('KE','37','Kakamega'),
('KE','38','Vihiga'),
('KE','39','Bungoma'),
('KE','40','Busia'),
('KE','41','Siaya'),
('KE','42','Kisumu'),
('KE','43','Homa Bay'),
('KE','44','Migori'),
('KE','45','Kisii'),
('KE','46','Nyamira'),
('KE','47','Nairobi')
ON CONFLICT DO NOTHING;
