use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use tokio::sync::Mutex as AsyncMutex;
use tokio_util::sync::CancellationToken;
use wiremock::matchers::{header_exists, method, path, query_param};
use wiremock::{Mock, MockServer, Request, ResponseTemplate};

use oss_sdk::aliyun::AliyunOssDriver;
use oss_sdk::driver::{StorageDriver, create_driver};
use oss_sdk::error::extract_xml_error_endpoint;
use oss_sdk::model::{
    AccountProfile, ListObjectsParams, PresignOptions, ProviderKind, ScopedBucket,
};
use oss_sdk::r2_api::CloudflareR2ApiDriver;
use oss_sdk::sts::assume_role_against_url;
use oss_sdk::sync::{SyncActionKind, SyncMode, TrashHook, compute_sync_plan, execute_sync_plan};
use oss_sdk::transfer::{
    MultipartCheckpoint, NoopObserver, StopMode, TransferObserver, TransferProgress, UploadOptions,
    download_file, fetch_remote_url_to_bucket, upload_file,
};

fn mock_s3_profile(uri: &str) -> AccountProfile {
    AccountProfile {
        uuid: "s3-test".into(),
        provider: ProviderKind::CustomS3,
        name: "Mock S3".into(),
        access_key: "AKTEST123".into(),
        secret_key: "SKTEST456".into(),
        session_token: Some("STS-TOKEN".into()),
        endpoint: Some(uri.to_string()),
        region: Some("us-east-1".into()),
        force_path_style: true,
        proxy_url: Some("direct".into()),
        default_bucket: Some("my-bucket".into()),
        ..Default::default()
    }
}

fn mock_aliyun_profile(uri: &str) -> AccountProfile {
    AccountProfile {
        uuid: "ali-test".into(),
        provider: ProviderKind::AliyunOss,
        name: "Mock Aliyun".into(),
        access_key: "LTAI5tMock".into(),
        secret_key: "SecretMockValue".into(),
        endpoint: Some(uri.to_string()),
        region: Some("oss-cn-hangzhou".into()),
        proxy_url: Some("direct".into()),
        default_custom_domain: Some("cdn.demo.com".into()),
        ..Default::default()
    }
}

#[tokio::test]
async fn s3_driver_signs_and_lists_and_deletes_batch() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/"))
        .and(header_exists("authorization"))
        .and(header_exists("x-amz-date"))
        .and(header_exists("x-amz-security-token"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<ListAllMyBucketsResult><Buckets><Bucket><Name>alpha</Name><CreationDate>2026-01-01T00:00:00Z</CreationDate></Bucket></Buckets></ListAllMyBucketsResult>"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/alpha/"))
        .and(query_param("list-type", "2"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<ListBucketResult><IsTruncated>false</IsTruncated><CommonPrefixes><Prefix>img/</Prefix></CommonPrefixes><Contents><Key>hello.txt</Key><Size>5</Size><ETag>"5d41402abc4b2a76b9719d911017c592"</ETag></Contents></ListBucketResult>"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/alpha/"))
        .and(query_param("delete", ""))
        .and(header_exists("content-md5"))
        .respond_with(ResponseTemplate::new(200).set_body_string("<DeleteResult/>"))
        .mount(&server)
        .await;

    let driver = create_driver(mock_s3_profile(&server.uri()), None).unwrap();
    let buckets = driver.list_buckets().await.unwrap();
    assert_eq!(buckets.len(), 1);
    assert_eq!(buckets[0].name, "alpha");

    let page = driver
        .list_objects(&ListObjectsParams {
            bucket: "alpha".into(),
            prefix: String::new(),
            delimiter: Some("/".into()),
            continuation_token: None,
            max_keys: 100,
        })
        .await
        .unwrap();
    assert_eq!(page.items.len(), 2);
    assert!(page.items[0].is_dir);
    assert_eq!(page.items[1].key, "hello.txt");

    driver
        .delete_objects("alpha", &["hello.txt".into(), "other.txt".into()])
        .await
        .unwrap();
}

#[tokio::test]
async fn aliyun_driver_signs_v4_and_calls_native_extensions() {
    // Wiremock mounts at loopback IP; override target host test via AliyunOssDriver custom endpoint
    // Wait: virtual-hosted resolution prepends bucket to IP unless using custom host in URL;
    // so test V4 signing header inspection on service root (`list_buckets`) and local HTTP mock
    // using localhost subdomain resolution (`http://127.0.0.1` service root ops) + `presign_url`.
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/"))
        .respond_with(|req: &Request| {
            let auth = req
                .headers
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            assert!(auth.starts_with("OSS4-HMAC-SHA256 Credential=LTAI5tMock/"));
            assert!(auth.contains("/cn-hangzhou/oss/aliyun_v4_request"));
            assert!(auth.contains("AdditionalHeaders=host"));
            ResponseTemplate::new(200).set_body_string(
                r#"<ListAllMyBucketsResult><Buckets><Bucket><Name>oss-bkt</Name><Location>oss-cn-hangzhou</Location></Bucket></Buckets></ListAllMyBucketsResult>"#,
            )
        })
        .mount(&server)
        .await;

    let driver = AliyunOssDriver::new(mock_aliyun_profile(&server.uri()), None).unwrap();
    let caps = driver.capabilities();
    assert!(caps.supports_bucket_stat);
    assert!(caps.supports_cname);
    assert!(caps.supports_crc64);

    let buckets = driver.list_buckets().await.unwrap();
    assert_eq!(buckets[0].name, "oss-bkt");

    let signed = driver
        .presign_url(&PresignOptions {
            bucket: "oss-bkt".into(),
            key: "pics/avatar.png".into(),
            method: "GET".into(),
            expires_secs: 600,
            custom_domain: Some("img.demo.com".into()),
            image_style: Some("x-oss-process=style/thumb".into()),
            response_content_disposition: None,
        })
        .unwrap();
    assert!(signed.starts_with("https://img.demo.com/pics/avatar.png?"));
    assert!(signed.contains("x-oss-process=style%2Fthumb"));
    assert!(signed.contains("x-oss-signature-version=OSS4-HMAC-SHA256"));

    Mock::given(method("GET"))
        .and(path("/oss-bkt/pics/avatar.png"))
        .and(query_param("acl", ""))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            "<AccessControlPolicy><AccessControlList><Grant>public-read</Grant></AccessControlList></AccessControlPolicy>",
        ))
        .mount(&server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/oss-bkt/pics/avatar.png"))
        .and(query_param("acl", ""))
        .respond_with(|req: &Request| {
            assert_eq!(
                req.headers
                    .get("x-oss-object-acl")
                    .and_then(|v| v.to_str().ok()),
                Some("private")
            );
            ResponseTemplate::new(200)
        })
        .mount(&server)
        .await;

    let obj_acl = driver
        .get_object_acl("oss-bkt", "pics/avatar.png")
        .await
        .unwrap();
    assert_eq!(obj_acl, Some(oss_sdk::model::BucketAcl::PublicRead));
    driver
        .put_object_acl(
            "oss-bkt",
            "pics/avatar.png",
            &oss_sdk::model::BucketAcl::Private,
        )
        .await
        .unwrap();
}

struct RecordingObserver {
    checkpoints: Mutex<Vec<MultipartCheckpoint>>,
    last_progress: Mutex<TransferProgress>,
}

impl TransferObserver for RecordingObserver {
    fn on_progress(&self, progress: TransferProgress) {
        *self.last_progress.lock().unwrap() = progress;
    }
    fn on_checkpoint(&self, checkpoint: &MultipartCheckpoint) {
        self.checkpoints.lock().unwrap().push(checkpoint.clone());
    }
}

#[derive(Default)]
struct InMemoryBucketState {
    uploaded_parts: Mutex<BTreeMap<u32, Vec<u8>>>,
    objects: Mutex<BTreeMap<String, Vec<u8>>>,
    part_upload_calls: AtomicUsize,
}

#[tokio::test]
async fn multipart_upload_resumes_from_checkpoint_without_reuploading_part1() {
    let server = MockServer::start().await;
    let state = Arc::new(InMemoryBucketState::default());

    // Initiate multipart
    Mock::given(method("POST"))
        .and(path("/bkt/big.bin"))
        .and(query_param("uploads", ""))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            "<InitiateMultipartUploadResult><UploadId>up-123</UploadId></InitiateMultipartUploadResult>",
        ))
        .mount(&server)
        .await;

    // Upload part 1 and part 2
    let st_part = Arc::clone(&state);
    Mock::given(method("PUT"))
        .and(path("/bkt/big.bin"))
        .respond_with(move |req: &Request| {
            let part_num: u32 = req
                .url
                .query_pairs()
                .find(|(k, _)| k == "partNumber")
                .map(|(_, v)| v.parse().unwrap())
                .unwrap();
            st_part.part_upload_calls.fetch_add(1, Ordering::SeqCst);
            st_part
                .uploaded_parts
                .lock()
                .unwrap()
                .insert(part_num, req.body.clone());
            ResponseTemplate::new(200).insert_header("ETag", format!("\"etag-{part_num}\""))
        })
        .mount(&server)
        .await;

    // Complete multipart
    let st_complete = Arc::clone(&state);
    Mock::given(method("POST"))
        .and(path("/bkt/big.bin"))
        .and(query_param("uploadId", "up-123"))
        .respond_with(move |_req: &Request| {
            let mut joined = Vec::new();
            let guard = st_complete.uploaded_parts.lock().unwrap();
            for bytes in guard.values() {
                joined.extend_from_slice(bytes);
            }
            st_complete
                .objects
                .lock()
                .unwrap()
                .insert("big.bin".into(), joined);
            ResponseTemplate::new(200).insert_header("ETag", "\"final-etag\"")
        })
        .mount(&server)
        .await;

    // Download endpoint supporting Range header
    let st_get = Arc::clone(&state);
    Mock::given(method("GET"))
        .and(path("/bkt/big.bin"))
        .respond_with(move |req: &Request| {
            let data = st_get
                .objects
                .lock()
                .unwrap()
                .get("big.bin")
                .cloned()
                .unwrap();
            if let Some(range_hdr) = req.headers.get("range").and_then(|v| v.to_str().ok())
                && let Some(pos) = range_hdr
                    .strip_prefix("bytes=")
                    .and_then(|s| s.strip_suffix('-'))
            {
                let start: usize = pos.parse().unwrap();
                return ResponseTemplate::new(206).set_body_bytes(data[start..].to_vec());
            }
            ResponseTemplate::new(200).set_body_bytes(data)
        })
        .mount(&server)
        .await;

    let tmp = tempfile::tempdir().unwrap();
    let src_path = tmp.path().join("big.bin");
    // 6 MiB payload so DEFAULT_PART_SIZE (5 MiB) splits into Part 1 (5 MiB) + Part 2 (1 MiB)
    let total_size = 6 * 1024 * 1024;
    let payload: Vec<u8> = (0..total_size).map(|i| (i % 251) as u8).collect();
    std::fs::write(&src_path, &payload).unwrap();

    // Pretend Part 1 was already completed & persisted before pause!
    let part1_len = 5 * 1024 * 1024usize;
    state
        .uploaded_parts
        .lock()
        .unwrap()
        .insert(1, payload[..part1_len].to_vec());

    let meta = std::fs::metadata(&src_path).unwrap();
    let mtime_ms = meta
        .modified()
        .unwrap()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;

    let mut completed = BTreeMap::new();
    completed.insert(1u32, "etag-1".to_string());
    let resumed_cp = MultipartCheckpoint {
        upload_id: "up-123".into(),
        part_size: part1_len as u64,
        completed_parts: completed,
        file_size: payload.len() as u64,
        file_mtime_ms: Some(mtime_ms),
    };

    let driver: Arc<dyn StorageDriver> =
        Arc::from(create_driver(mock_s3_profile(&server.uri()), None).unwrap());
    let observer = Arc::new(RecordingObserver {
        checkpoints: Mutex::new(Vec::new()),
        last_progress: Mutex::new(Default::default()),
    });

    let outcome = upload_file(
        Arc::clone(&driver),
        UploadOptions {
            bucket: "bkt".into(),
            key: "big.bin".into(),
            local_path: src_path,
            overwrite: true,
            multipart_threshold: part1_len as u64,
            part_concurrency: 2,
            checkpoint: Some(resumed_cp),
        },
        CancellationToken::new(),
        Arc::new(AsyncMutex::new(StopMode::Pause)),
        observer.clone(),
    )
    .await
    .unwrap();

    assert_eq!(outcome.etag.as_deref(), Some("final-etag"));
    // CRITICAL ASSERTION: only Part 2 should have hit the network (`part_upload_calls == 1`)!
    assert_eq!(state.part_upload_calls.load(Ordering::SeqCst), 1);

    // Now test partial `.part` download resume
    let dl_path = tmp.path().join("downloaded.bin");
    let part_file = tmp.path().join("downloaded.bin.part");
    std::fs::write(&part_file, &payload[..12345]).unwrap();

    let got_bytes = download_file(
        Arc::clone(&driver),
        "bkt",
        "big.bin",
        &dl_path,
        Some(payload.len() as u64),
        CancellationToken::new(),
        Arc::new(AsyncMutex::new(StopMode::Cancel)),
        Arc::new(NoopObserver),
    )
    .await
    .unwrap();

    assert_eq!(got_bytes as usize, payload.len());
    assert!(!part_file.exists());
    assert_eq!(std::fs::read(&dl_path).unwrap(), payload);
}

#[tokio::test]
async fn remote_url_fetch_streams_into_bucket() {
    let source = MockServer::start().await;
    let dest = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/archive.json"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("content-type", "application/json")
                .set_body_string(r#"{"hello":"world"}"#),
        )
        .mount(&source)
        .await;

    let captured = Arc::new(Mutex::new(Vec::<u8>::new()));
    let cap_clone = Arc::clone(&captured);
    Mock::given(method("PUT"))
        .and(path("/bkt/imported/archive.json"))
        .respond_with(move |req: &Request| {
            *cap_clone.lock().unwrap() = req.body.clone();
            ResponseTemplate::new(200).insert_header("ETag", "\"etag-fetch\"")
        })
        .mount(&dest)
        .await;

    let driver: Arc<dyn StorageDriver> =
        Arc::from(create_driver(mock_s3_profile(&dest.uri()), None).unwrap());
    let out = fetch_remote_url_to_bucket(
        driver,
        &format!("{}/archive.json", source.uri()),
        "bkt",
        "imported/archive.json",
        Some("direct"),
        CancellationToken::new(),
        Arc::new(NoopObserver),
    )
    .await
    .unwrap();

    assert_eq!(out.etag.as_deref(), Some("etag-fetch"));
    assert_eq!(captured.lock().unwrap().as_slice(), br#"{"hello":"world"}"#);
}

#[tokio::test]
async fn sync_engine_plans_and_executes_cloud_overwrite_via_trash_hook() {
    let server = MockServer::start().await;
    let remote_content = b"cloud-authoritative-bytes".to_vec();

    Mock::given(method("GET"))
        .and(path("/sync-bkt/"))
        .and(query_param("list-type", "2"))
        .respond_with(ResponseTemplate::new(200).set_body_string(format!(
            r#"<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>app/config.json</Key><Size>{}</Size><LastModified>2026-12-07T01:00:00.000Z</LastModified></Contents></ListBucketResult>"#,
            remote_content.len()
        )))
        .mount(&server)
        .await;

    Mock::given(method("HEAD"))
        .and(path("/sync-bkt/app/config.json"))
        .respond_with(
            ResponseTemplate::new(200).insert_header("content-length", remote_content.len()),
        )
        .mount(&server)
        .await;

    let rc = remote_content.clone();
    Mock::given(method("GET"))
        .and(path("/sync-bkt/app/config.json"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(rc))
        .mount(&server)
        .await;

    let tmp = tempfile::tempdir().unwrap();
    let local_dir = tmp.path().join("mirror");
    let log_dir = tmp.path().join("logs");
    std::fs::create_dir_all(&local_dir).unwrap();
    std::fs::write(local_dir.join("stale.txt"), b"remove me to trash").unwrap();

    let driver: Arc<dyn StorageDriver> =
        Arc::from(create_driver(mock_s3_profile(&server.uri()), None).unwrap());
    let plan = compute_sync_plan(
        driver.as_ref(),
        "sync-bkt",
        "app/",
        &local_dir,
        SyncMode::CloudOverwriteLocal,
        &CancellationToken::new(),
    )
    .await
    .unwrap();

    assert_eq!(plan.download_count, 1);
    assert_eq!(plan.local_trash_count, 1);
    assert!(
        plan.items
            .iter()
            .any(|i| i.kind == SyncActionKind::LocalTrash)
    );

    let trashed: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let trashed_hook_ref = Arc::clone(&trashed);
    let trash_hook: TrashHook = Arc::new(move |p: &Path| {
        trashed_hook_ref
            .lock()
            .unwrap()
            .push(p.file_name().unwrap().to_string_lossy().into_owned());
        std::fs::remove_file(p)?;
        Ok(())
    });

    let report = execute_sync_plan(
        driver,
        &plan,
        &log_dir,
        trash_hook,
        CancellationToken::new(),
        None,
    )
    .await
    .unwrap();

    assert_eq!(report.succeeded, 2);
    assert!(report.failed.is_empty());
    assert!(report.log_path.exists());
    assert_eq!(trashed.lock().unwrap().as_slice(), &["stale.txt"]);
    assert_eq!(
        std::fs::read(local_dir.join("config.json")).unwrap(),
        remote_content
    );
}

#[tokio::test]
async fn scoped_ram_test_connection_falls_back_to_list_objects_prefix() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/"))
        .respond_with(ResponseTemplate::new(403).set_body_string(
            "<Error><Code>AccessDenied</Code><Message>ListBuckets denied</Message></Error>",
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/restricted-bkt/"))
        .and(query_param("list-type", "2"))
        .and(query_param("prefix", "team-dev/"))
        .respond_with(
            ResponseTemplate::new(200).set_body_string(
                "<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>team-dev/ok.txt</Key><Size>12</Size></Contents></ListBucketResult>",
            ),
        )
        .mount(&server)
        .await;

    let mut profile = mock_s3_profile(&server.uri());
    profile.default_bucket = None;
    profile.scoped_buckets = vec![ScopedBucket {
        bucket: "restricted-bkt".into(),
        region: Some("us-east-1".into()),
        prefix: Some("team-dev/".into()),
    }];

    let driver = create_driver(profile, None).unwrap();
    let report = driver.test_connection().await.unwrap();
    assert!(report.ok);
    assert_eq!(report.bucket_count, 1);
    assert!(
        report
            .message
            .as_deref()
            .unwrap_or("")
            .contains("restricted-bkt")
    );
}

#[tokio::test]
async fn aliyun_routes_multi_region_buckets_and_parses_redirect_endpoint() {
    let hk_profile = AccountProfile {
        uuid: "ali-hk".into(),
        provider: ProviderKind::AliyunOss,
        name: "Multi-Region".into(),
        access_key: "LTAI5tMock".into(),
        secret_key: "SecretMockValue".into(),
        region: Some("oss-cn-hangzhou".into()),
        proxy_url: Some("direct".into()),
        scoped_buckets: vec![ScopedBucket {
            bucket: "hk-transfer".into(),
            region: Some("oss-cn-hongkong".into()),
            prefix: None,
        }],
        ..Default::default()
    };

    let driver = AliyunOssDriver::new(hk_profile.clone(), None).unwrap();
    let presigned = driver
        .presign_url(&PresignOptions {
            bucket: "hk-transfer".into(),
            key: "builds/app.zip".into(),
            method: "GET".into(),
            expires_secs: 300,
            custom_domain: None,
            image_style: None,
            response_content_disposition: None,
        })
        .unwrap();
    assert!(
        presigned.starts_with("https://hk-transfer.oss-cn-hongkong.aliyuncs.com/builds/app.zip?")
    );
    assert!(presigned.contains("cn-hongkong%2Foss%2Faliyun_v4_request"));

    let ep_xml = r#"<Error><Code>SecondLevelDomainForbidden</Code><Endpoint>hk-transfer.oss-cn-hongkong.aliyuncs.com</Endpoint></Error>"#;
    assert_eq!(
        extract_xml_error_endpoint(ep_xml).as_deref(),
        Some("hk-transfer.oss-cn-hongkong.aliyuncs.com")
    );
    let rerouted = hk_profile.with_bucket_region("oss-cn-hongkong.aliyuncs.com");
    assert_eq!(rerouted.region.as_deref(), Some("oss-cn-hongkong"));
    assert_eq!(rerouted.aliyun_signing_region(), "cn-hongkong");
}

#[tokio::test]
async fn sts_assume_role_signs_acs3_and_parses_credentials() {
    let server = MockServer::start().await;

    Mock::given(method("POST"))
        .and(path("/"))
        .and(query_param("RoleArn", "acs:ram::123456:role/oss-readonly"))
        .and(query_param("RoleSessionName", "dev-session"))
        .and(header_exists("x-acs-signature-nonce"))
        .and(header_exists("x-acs-content-sha256"))
        .respond_with(|req: &Request| {
            let auth = req
                .headers
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            assert!(auth.starts_with("ACS3-HMAC-SHA256 Credential=LTAI5tCaller,"));
            assert_eq!(
                req.headers
                    .get("x-acs-action")
                    .and_then(|v| v.to_str().ok()),
                Some("AssumeRole")
            );
            ResponseTemplate::new(200).set_body_string(
                r#"<AssumeRoleResponse>
  <Credentials>
    <AccessKeyId>STS.NUabc123</AccessKeyId>
    <AccessKeySecret>TempSecretXYZ</AccessKeySecret>
    <SecurityToken>CAIS+TempToken==</SecurityToken>
    <Expiration>2099-12-07T18:00:00Z</Expiration>
  </Credentials>
</AssumeRoleResponse>"#,
            )
        })
        .mount(&server)
        .await;

    let profile = AccountProfile {
        uuid: "sts-test".into(),
        provider: ProviderKind::AliyunOss,
        name: "RAM Role Test".into(),
        access_key: "LTAI5tCaller".into(),
        secret_key: "CallerSecret".into(),
        ram_role_arn: Some("acs:ram::123456:role/oss-readonly".into()),
        ram_session_name: Some("dev-session".into()),
        sts_region: Some("cn-hangzhou".into()),
        proxy_url: Some("direct".into()),
        ..Default::default()
    };

    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let creds = assume_role_against_url(&client, &server.uri(), &profile)
        .await
        .unwrap();
    assert_eq!(creds.access_key_id, "STS.NUabc123");
    assert_eq!(creds.access_key_secret, "TempSecretXYZ");
    assert_eq!(creds.security_token, "CAIS+TempToken==");
    assert!(creds.expires_at.is_some());
}

#[tokio::test]
async fn cloudflare_r2_api_driver_lists_buckets_objects_custom_domains_and_stats() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/accounts/acc123/r2/buckets"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"{"success":true,"result":{"buckets":[{"name":"r2-assets","location":"apac","creation_date":"2026-12-01T00:00:00Z"}]}}"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/accounts/acc123/r2/buckets/r2-assets/objects"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"{"success":true,"result":[{"key":"media/hero.webp","size":2048,"etag":"\"abc123\"","last_modified":"2026-12-07T10:00:00Z"}],"result_info":{"delimited":["media/sub/"],"is_truncated":false,"cursor":""}}"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/accounts/acc123/r2/buckets/r2-assets/domains/custom"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"{"success":true,"result":{"domains":[{"domain":"cdn.example.com","enabled":true,"status":{"ownership":"active","ssl":"active"}}]}}"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path(
            "/accounts/acc123/r2/buckets/r2-assets/domains/managed",
        ))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"{"success":true,"result":{"enabled":true,"domain":"pub-demo123.r2.dev"}}"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/accounts/acc123/r2/buckets/r2-assets/usage"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"{"success":true,"result":{"payloadSize":"65536","objectCount":"12"}}"#,
        ))
        .mount(&server)
        .await;

    let profile = AccountProfile {
        uuid: "r2-api-1".into(),
        provider: ProviderKind::CloudflareR2,
        name: "R2 API Token".into(),
        account_id: Some("acc123".into()),
        cf_api_token: Some("cf-token-xyz".into()),
        proxy_url: Some("direct".into()),
        ..Default::default()
    };

    let driver = CloudflareR2ApiDriver::new_with_base_url(profile, None, &server.uri()).unwrap();
    let buckets = driver.list_buckets().await.unwrap();
    assert_eq!(buckets.len(), 1);
    assert_eq!(buckets[0].name, "r2-assets");

    let page = driver
        .list_objects(&ListObjectsParams {
            bucket: "r2-assets".into(),
            prefix: "media/".into(),
            delimiter: Some("/".into()),
            continuation_token: None,
            max_keys: 50,
        })
        .await
        .unwrap();
    assert_eq!(page.items.len(), 2);
    assert!(page.items[0].is_dir);
    assert_eq!(page.items[0].name, "sub");
    assert_eq!(page.items[1].key, "media/hero.webp");

    let cnames = driver.list_cnames("r2-assets").await.unwrap();
    assert_eq!(cnames.len(), 2);
    assert_eq!(cnames[0].domain, "cdn.example.com");
    assert_eq!(cnames[1].domain, "pub-demo123.r2.dev");

    let stat = driver.get_bucket_stat("r2-assets").await.unwrap().unwrap();
    assert_eq!(stat.storage_bytes, 65536);
    assert_eq!(stat.object_count, 12);
}

#[test]
fn cloudflare_r2_s3_jurisdiction_and_account_id_extraction() {
    let mut eu = AccountProfile {
        uuid: "r2-eu".into(),
        provider: ProviderKind::CloudflareR2,
        name: "R2 EU".into(),
        account_id: Some("0123456789abcdef0123456789abcdef".into()),
        r2_jurisdiction: Some("eu".into()),
        ..Default::default()
    };
    assert_eq!(
        eu.resolved_endpoint().unwrap().as_str(),
        "https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com/"
    );

    eu.account_id = None;
    eu.endpoint = Some("https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com".into());
    assert_eq!(
        eu.resolved_r2_account_id().as_deref(),
        Some("0123456789abcdef0123456789abcdef")
    );
}

#[tokio::test]
async fn computes_directory_stats_with_storage_class_breakdown() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/alpha/"))
        .and(query_param("list-type", "2"))
        .and(query_param("prefix", "frontend/"))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<ListBucketResult>
                <IsTruncated>false</IsTruncated>
                <Contents>
                    <Key>frontend/</Key>
                    <Size>0</Size>
                    <StorageClass>Standard</StorageClass>
                </Contents>
                <Contents>
                    <Key>frontend/chat_mode/a.svg</Key>
                    <Size>1200</Size>
                    <StorageClass>Standard</StorageClass>
                </Contents>
                <Contents>
                    <Key>frontend/chat_mode/b.svg</Key>
                    <Size>800</Size>
                    <StorageClass>Standard</StorageClass>
                </Contents>
                <Contents>
                    <Key>frontend/archive/c.zip</Key>
                    <Size>512</Size>
                    <StorageClass>Archive</StorageClass>
                </Contents>
            </ListBucketResult>"#,
        ))
        .mount(&server)
        .await;

    let driver = create_driver(mock_s3_profile(&server.uri()), None).unwrap();
    let stats = oss_sdk::driver::compute_directory_stats(driver.as_ref(), "alpha", "frontend/", 10)
        .await
        .unwrap();

    assert_eq!(stats.prefix, "frontend/");
    assert_eq!(stats.object_count, 3);
    assert_eq!(stats.total_bytes, 2512);
    assert_eq!(stats.subdir_count, 2);
    assert!(!stats.truncated);
    assert_eq!(stats.by_storage_class.len(), 2);
    assert_eq!(stats.by_storage_class[0].storage_class, "Standard");
    assert_eq!(stats.by_storage_class[0].object_count, 2);
    assert_eq!(stats.by_storage_class[0].total_bytes, 2000);
    assert_eq!(stats.by_storage_class[1].storage_class, "Archive");
    assert_eq!(stats.by_storage_class[1].object_count, 1);
    assert_eq!(stats.by_storage_class[1].total_bytes, 512);
}

#[tokio::test]
async fn aliyun_driver_fetches_governance_and_meta_query_dir_stats() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/gov-bkt/"))
        .and(query_param("referer", ""))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<RefererConfiguration>
                <AllowEmptyReferer>false</AllowEmptyReferer>
                <AllowTruncateQueryString>true</AllowTruncateQueryString>
                <RefererList><Referer>https://*.example.com</Referer></RefererList>
            </RefererConfiguration>"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/gov-bkt/"))
        .and(query_param("encryption", ""))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<ServerSideEncryptionRule><ApplyServerSideEncryptionByDefault><SSEAlgorithm>AES256</SSEAlgorithm></ApplyServerSideEncryptionByDefault></ServerSideEncryptionRule>"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/no-enc-bkt/"))
        .and(query_param("encryption", ""))
        .respond_with(ResponseTemplate::new(404).set_body_string(
            "<Error><Code>NoSuchServerSideEncryptionRule</Code><Message>None</Message></Error>",
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/gov-bkt/"))
        .and(query_param("lifecycle", ""))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<LifecycleConfiguration><Rule><ID>clean-tmp</ID><Prefix>tmp/</Prefix><Status>Enabled</Status><Expiration><Days>30</Days></Expiration></Rule></LifecycleConfiguration>"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/gov-bkt/"))
        .and(query_param("tagging", ""))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<Tagging><TagSet><Tag><Key>env</Key><Value>prod</Value></Tag></TagSet></Tagging>"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/gov-bkt/"))
        .and(query_param("metaQuery", ""))
        .respond_with(ResponseTemplate::new(200).set_body_string(
            r#"<MetaQueryStatus><State>Running</State><Phase>IncrementalScanning</Phase></MetaQueryStatus>"#,
        ))
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/gov-bkt/"))
        .and(query_param("comp", "query"))
        .and(query_param("metaQuery", ""))
        .respond_with(|req: &Request| {
            let body = String::from_utf8_lossy(&req.body);
            assert!(body.contains("<MetaQuery>"));
            assert!(body.contains("assets/"));
            ResponseTemplate::new(200).set_body_string(
                r#"<MetaQuery>
                    <Aggregations>
                        <Aggregation><Field>Size</Field><Operation>sum</Operation><Value>3410</Value></Aggregation>
                        <Aggregation><Field>Size</Field><Operation>count</Operation><Value>10</Value></Aggregation>
                        <Aggregation>
                            <Field>OSSStorageClass</Field>
                            <Operation>group</Operation>
                            <Groups>
                                <Group><Value>Standard</Value><Count>8</Count></Group>
                                <Group><Value>IA</Value><Count>2</Count></Group>
                            </Groups>
                        </Aggregation>
                    </Aggregations>
                </MetaQuery>"#,
            )
        })
        .mount(&server)
        .await;

    let driver = AliyunOssDriver::new(mock_aliyun_profile(&server.uri()), None).unwrap();

    let referer = driver.get_bucket_referer("gov-bkt").await.unwrap().unwrap();
    assert!(!referer.allow_empty_referer);
    assert_eq!(referer.referer_list, vec!["https://*.example.com"]);

    let enc = driver
        .get_bucket_encryption("gov-bkt")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(enc.sse_algorithm, "AES256");
    assert_eq!(
        driver.get_bucket_encryption("no-enc-bkt").await.unwrap(),
        None
    );

    let rules = driver.get_bucket_lifecycle("gov-bkt").await.unwrap();
    assert_eq!(rules.len(), 1);
    assert_eq!(rules[0].prefix, "tmp/");
    assert_eq!(rules[0].expiration_days, Some(30));

    let tags = driver.get_bucket_tags("gov-bkt").await.unwrap();
    assert_eq!(tags.len(), 1);
    assert_eq!(tags[0].key, "env");
    assert_eq!(tags[0].value, "prod");

    let mq = driver
        .get_meta_query_status("gov-bkt")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(mq.state, "Running");

    let stats = oss_sdk::driver::compute_directory_stats_prefer_meta_query(
        &driver, "gov-bkt", "assets/", 10,
    )
    .await
    .unwrap();
    assert_eq!(stats.source.as_deref(), Some("meta_query"));
    assert_eq!(stats.object_count, 10);
    assert_eq!(stats.total_bytes, 3410);
    assert_eq!(stats.by_storage_class.len(), 2);
}
