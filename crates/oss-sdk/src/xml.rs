use quick_xml::Reader;
use quick_xml::Writer;
use quick_xml::escape::resolve_xml_entity;
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use std::io::Cursor;

use crate::error::{SdkError, SdkResult};
use crate::http_client::parse_timestamp_ms;
use crate::model::{
    BucketAcl, BucketEncryption, BucketInfo, BucketReferer, BucketSummary, BucketTag, CnameInfo,
    CorsRule, DirectoryStats, LifecycleRule, LifecycleTransition, ListObjectsPage, MetaQueryStatus,
    MultipartUploadItem, ObjectItem, StorageClassStat,
};

/// Decodes character data, CDATA, and XML character/entity references into `dst` (quick-xml 0.42).
pub(crate) fn append_xml_text_event(dst: &mut String, ev: &Event<'_>) -> SdkResult<()> {
    match ev {
        Event::Text(t) => dst.push_str(t.as_ref()),
        Event::CData(c) => dst.push_str(c.as_ref()),
        Event::GeneralRef(r) => {
            if let Some(ch) = r
                .resolve_char_ref()
                .map_err(|e| SdkError::XmlParse(e.to_string()))?
            {
                dst.push(ch);
            } else {
                let name: &str = r.as_ref();
                if let Some(resolved) = resolve_xml_entity(name) {
                    dst.push_str(resolved);
                } else {
                    dst.push('&');
                    dst.push_str(name);
                    dst.push(';');
                }
            }
        }
        _ => {}
    }
    Ok(())
}

/// Parses `<ListAllMyBucketsResult>` returned by S3 `GET /` and Aliyun OSS `GET /`.
pub fn parse_list_buckets(xml: &str) -> SdkResult<Vec<BucketSummary>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut buckets = Vec::new();
    let mut in_bucket = false;
    let mut current_tag = String::new();
    let mut text_buf = String::new();
    let mut cur = BucketSummary::default();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Bucket" {
                    in_bucket = true;
                    cur = BucketSummary::default();
                } else if in_bucket {
                    current_tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_bucket => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Bucket" && in_bucket {
                    if cur.region.is_none() {
                        cur.region = cur.location.clone();
                    }
                    buckets.push(std::mem::take(&mut cur));
                    in_bucket = false;
                } else if in_bucket && name == current_tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    match current_tag.as_str() {
                        "Name" => cur.name = text,
                        "Location" => cur.location = Some(text),
                        "BucketRegion" | "Region" => cur.region = Some(text),
                        "CreationDate" => cur.creation_date = Some(text),
                        "ExtranetEndpoint" => cur.extranet_endpoint = Some(text),
                        "IntranetEndpoint" => cur.intranet_endpoint = Some(text),
                        "StorageClass" => cur.storage_class = Some(text),
                        _ => {}
                    }
                }
                current_tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }

    Ok(buckets)
}

/// Parses `<ListBucketResult>` (both S3 `list-type=2` / `v1` and Aliyun OSS `list-type=2` / `v1`).
pub fn parse_list_objects(
    xml: &str,
    bucket: &str,
    requested_prefix: &str,
) -> SdkResult<ListObjectsPage> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();

    let mut page = ListObjectsPage {
        bucket: bucket.to_string(),
        prefix: requested_prefix.to_string(),
        items: Vec::new(),
        is_truncated: false,
        next_continuation_token: None,
    };

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Scope {
        Root,
        Contents,
        CommonPrefixes,
    }

    let mut scope = Scope::Root;
    let mut current_tag = String::new();
    let mut text_buf = String::new();
    let mut cur_obj = ObjectItem::default();
    let mut next_marker_fallback: Option<String> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                match name.as_str() {
                    "Contents" => {
                        scope = Scope::Contents;
                        cur_obj = ObjectItem::default();
                    }
                    "CommonPrefixes" => {
                        scope = Scope::CommonPrefixes;
                    }
                    _ => current_tag = name,
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == current_tag {
                    let raw = std::mem::take(&mut text_buf);
                    let trimmed = raw.trim();
                    match (scope, current_tag.as_str()) {
                        (Scope::Root, "IsTruncated") => {
                            page.is_truncated = trimmed.eq_ignore_ascii_case("true");
                        }
                        (Scope::Root, "NextContinuationToken") if !raw.is_empty() => {
                            page.next_continuation_token = Some(raw);
                        }
                        (Scope::Root, "NextMarker") if !raw.is_empty() => {
                            next_marker_fallback = Some(raw);
                        }
                        (Scope::Contents, "Key") => cur_obj.key = raw,
                        (Scope::Contents, "Size") => {
                            cur_obj.size = trimmed.parse().unwrap_or(0);
                        }
                        (Scope::Contents, "LastModified") => {
                            cur_obj.last_modified_ms = parse_timestamp_ms(trimmed);
                            cur_obj.last_modified = Some(trimmed.to_string());
                        }
                        (Scope::Contents, "ETag") => {
                            cur_obj.etag = Some(trimmed.trim_matches('"').to_string());
                        }
                        (Scope::Contents, "StorageClass") => {
                            cur_obj.storage_class = Some(trimmed.to_string());
                        }
                        (Scope::Contents, "RestoreInfo") => {
                            cur_obj.restore_status = Some(trimmed.to_string());
                        }
                        (Scope::CommonPrefixes, "Prefix")
                            if !raw.is_empty() && raw != requested_prefix =>
                        {
                            let rel = raw
                                .strip_prefix(requested_prefix)
                                .unwrap_or(&raw)
                                .trim_end_matches('/')
                                .to_string();
                            if !rel.is_empty() {
                                page.items.push(ObjectItem {
                                    key: raw,
                                    name: rel,
                                    is_dir: true,
                                    size: 0,
                                    ..Default::default()
                                });
                            }
                        }
                        _ => {}
                    }
                }
                match name.as_str() {
                    "Contents" => {
                        // Skip folder marker self-entry (`foo/` matching requested_prefix).
                        if !cur_obj.key.is_empty() && cur_obj.key != requested_prefix {
                            let is_dir = cur_obj.key.ends_with('/');
                            let rel = cur_obj
                                .key
                                .strip_prefix(requested_prefix)
                                .unwrap_or(&cur_obj.key)
                                .trim_end_matches('/')
                                .to_string();
                            if !rel.is_empty() {
                                cur_obj.is_dir = is_dir;
                                cur_obj.name = rel;
                                page.items.push(std::mem::take(&mut cur_obj));
                            }
                        }
                        scope = Scope::Root;
                    }
                    "CommonPrefixes" => scope = Scope::Root,
                    _ => {}
                }
                current_tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }

    if page.next_continuation_token.is_none() {
        page.next_continuation_token = next_marker_fallback;
    }

    // Deduplicate CommonPrefixes and folder keys while sorting directories first.
    let mut seen_dirs = std::collections::HashSet::new();
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    for item in page.items {
        if item.is_dir {
            if seen_dirs.insert(item.key.clone()) {
                dirs.push(item);
            }
        } else {
            files.push(item);
        }
    }
    dirs.sort_by(|a, b| a.name.cmp(&b.name));
    page.items = dirs;
    page.items.extend(files);

    Ok(page)
}

/// Serializes S3/Aliyun `<CreateBucketConfiguration>` when region or storage class is requested.
pub fn build_create_bucket_xml(
    region: Option<&str>,
    storage_class: Option<&str>,
    redundancy: Option<&str>,
    is_aliyun: bool,
) -> SdkResult<Option<String>> {
    if is_aliyun {
        if storage_class.is_none() && redundancy.is_none() {
            return Ok(None);
        }
        let mut w = Writer::new(Cursor::new(Vec::new()));
        w.write_event(Event::Start(BytesStart::new("CreateBucketConfiguration")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
        if let Some(sc) = storage_class {
            write_text_elem(&mut w, "StorageClass", sc)?;
        }
        if let Some(dr) = redundancy {
            write_text_elem(&mut w, "DataRedundancyType", dr)?;
        }
        w.write_event(Event::End(BytesEnd::new("CreateBucketConfiguration")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
        return Ok(Some(
            String::from_utf8(w.into_inner().into_inner())
                .map_err(|e| SdkError::XmlParse(e.to_string()))?,
        ));
    }

    let Some(r) = region
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "us-east-1" && *s != "auto")
    else {
        return Ok(None);
    };
    let mut w = Writer::new(Cursor::new(Vec::new()));
    w.write_event(Event::Start(BytesStart::new("CreateBucketConfiguration")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    write_text_elem(&mut w, "LocationConstraint", r)?;
    w.write_event(Event::End(BytesEnd::new("CreateBucketConfiguration")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    Ok(Some(
        String::from_utf8(w.into_inner().into_inner())
            .map_err(|e| SdkError::XmlParse(e.to_string()))?,
    ))
}

/// Serializes `<Delete><Quiet>true</Quiet><Object><Key>...</Key></Object>...</Delete>`.
pub fn build_delete_objects_xml(keys: &[String]) -> SdkResult<String> {
    let mut w = Writer::new(Cursor::new(Vec::new()));
    w.write_event(Event::Start(BytesStart::new("Delete")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    write_text_elem(&mut w, "Quiet", "true")?;
    for key in keys {
        w.write_event(Event::Start(BytesStart::new("Object")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
        write_text_elem(&mut w, "Key", key)?;
        w.write_event(Event::End(BytesEnd::new("Object")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    }
    w.write_event(Event::End(BytesEnd::new("Delete")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    String::from_utf8(w.into_inner().into_inner()).map_err(|e| SdkError::XmlParse(e.to_string()))
}

/// Parses `<InitiateMultipartUploadResult><UploadId>...</UploadId></InitiateMultipartUploadResult>`.
pub fn parse_initiate_multipart(xml: &str) -> SdkResult<String> {
    parse_single_tag(xml, "UploadId")?.ok_or_else(|| {
        SdkError::XmlParse("Missing UploadId in multipart init response".to_string())
    })
}

/// Serializes `<CompleteMultipartUpload><Part><PartNumber>...</PartNumber><ETag>...</ETag></Part>...</CompleteMultipartUpload>`.
pub fn build_complete_multipart_xml(parts: &[(u32, String)]) -> SdkResult<String> {
    let mut w = Writer::new(Cursor::new(Vec::new()));
    w.write_event(Event::Start(BytesStart::new("CompleteMultipartUpload")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    for (num, etag) in parts {
        w.write_event(Event::Start(BytesStart::new("Part")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
        write_text_elem(&mut w, "PartNumber", &num.to_string())?;
        let quoted = if etag.starts_with('"') && etag.ends_with('"') {
            etag.clone()
        } else {
            format!("\"{etag}\"")
        };
        write_text_elem(&mut w, "ETag", &quoted)?;
        w.write_event(Event::End(BytesEnd::new("Part")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    }
    w.write_event(Event::End(BytesEnd::new("CompleteMultipartUpload")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    String::from_utf8(w.into_inner().into_inner()).map_err(|e| SdkError::XmlParse(e.to_string()))
}

/// Parses `<ListMultipartUploadsResult>`.
pub fn parse_list_multipart_uploads(xml: &str) -> SdkResult<Vec<MultipartUploadItem>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut out = Vec::new();
    let mut in_upload = false;
    let mut tag = String::new();
    let mut text_buf = String::new();
    let mut cur = MultipartUploadItem::default();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Upload" {
                    in_upload = true;
                    cur = MultipartUploadItem::default();
                } else if in_upload {
                    tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_upload => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Upload" && in_upload {
                    if !cur.upload_id.is_empty() {
                        out.push(std::mem::take(&mut cur));
                    }
                    in_upload = false;
                } else if in_upload && name == tag {
                    let raw = std::mem::take(&mut text_buf);
                    let trimmed = raw.trim();
                    match tag.as_str() {
                        "Key" => cur.key = raw,
                        "UploadId" => cur.upload_id = trimmed.to_string(),
                        "Initiated" => cur.initiated = Some(trimmed.to_string()),
                        "StorageClass" => cur.storage_class = Some(trimmed.to_string()),
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(out)
}

/// Parses `<CORSConfiguration>` (shared between S3 and Aliyun OSS).
pub fn parse_cors_rules(xml: &str) -> SdkResult<Vec<CorsRule>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut rules = Vec::new();
    let mut in_rule = false;
    let mut tag = String::new();
    let mut text_buf = String::new();
    let mut cur = CorsRule::default();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "CORSRule" {
                    in_rule = true;
                    cur = CorsRule::default();
                } else if in_rule {
                    tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_rule => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "CORSRule" && in_rule {
                    rules.push(std::mem::take(&mut cur));
                    in_rule = false;
                } else if in_rule && name == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    match tag.as_str() {
                        "ID" => cur.id = Some(text),
                        "AllowedOrigin" => cur.allowed_origins.push(text),
                        "AllowedMethod" => cur.allowed_methods.push(text),
                        "AllowedHeader" => cur.allowed_headers.push(text),
                        "ExposeHeader" => cur.expose_headers.push(text),
                        "MaxAgeSeconds" => cur.max_age_seconds = text.parse().ok(),
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(rules)
}

/// Serializes `<CORSConfiguration>` for `PutBucketCors`.
pub fn build_cors_rules_xml(rules: &[CorsRule]) -> SdkResult<String> {
    let mut w = Writer::new(Cursor::new(Vec::new()));
    w.write_event(Event::Start(BytesStart::new("CORSConfiguration")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    for rule in rules {
        w.write_event(Event::Start(BytesStart::new("CORSRule")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
        if let Some(id) = rule.id.as_deref().filter(|s| !s.is_empty()) {
            write_text_elem(&mut w, "ID", id)?;
        }
        for origin in &rule.allowed_origins {
            write_text_elem(&mut w, "AllowedOrigin", origin)?;
        }
        for method in &rule.allowed_methods {
            write_text_elem(&mut w, "AllowedMethod", method)?;
        }
        for hdr in &rule.allowed_headers {
            write_text_elem(&mut w, "AllowedHeader", hdr)?;
        }
        for exp in &rule.expose_headers {
            write_text_elem(&mut w, "ExposeHeader", exp)?;
        }
        if let Some(age) = rule.max_age_seconds {
            write_text_elem(&mut w, "MaxAgeSeconds", &age.to_string())?;
        }
        w.write_event(Event::End(BytesEnd::new("CORSRule")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    }
    w.write_event(Event::End(BytesEnd::new("CORSConfiguration")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    String::from_utf8(w.into_inner().into_inner()).map_err(|e| SdkError::XmlParse(e.to_string()))
}

/// Parses Aliyun OSS `<BucketInfo>` XML response (`?bucketInfo`).
pub fn parse_aliyun_bucket_info(xml: &str) -> SdkResult<BucketInfo> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut info = BucketInfo::default();
    let mut tag = String::new();
    let mut text_buf = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                tag = local_name(e.name().as_ref());
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                if local_name(e.name().as_ref()) == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    match tag.as_str() {
                        "Name" if info.name.is_empty() => info.name = text,
                        "Location" => info.location = Some(text),
                        "CreationDate" => info.creation_date = Some(text),
                        "Grant" => info.acl = Some(BucketAcl::from_wire(&text)),
                        "StorageClass" => info.storage_class = Some(text),
                        "DataRedundancyType" => info.data_redundancy_type = Some(text),
                        "TransferAcceleration" => {
                            info.transfer_acceleration = Some(text.eq_ignore_ascii_case("Enabled"));
                        }
                        "ExtranetEndpoint" => info.extranet_endpoint = Some(text),
                        "IntranetEndpoint" => info.intranet_endpoint = Some(text),
                        "Versioning" => info.versioning = Some(text),
                        "BlockPublicAccess" => {
                            info.block_public_access = Some(text.eq_ignore_ascii_case("true"));
                        }
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(info)
}

/// Parses Aliyun OSS `<BucketStat>` XML (`?stat`).
pub fn parse_aliyun_bucket_stat(xml: &str) -> SdkResult<crate::model::BucketStat> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut stat = crate::model::BucketStat::default();
    let mut tag = String::new();
    let mut text_buf = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                tag = local_name(e.name().as_ref());
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                if local_name(e.name().as_ref()) == tag {
                    let text = std::mem::take(&mut text_buf);
                    let trimmed = text.trim();
                    match tag.as_str() {
                        "Storage" => stat.storage_bytes = trimmed.parse().unwrap_or(0),
                        "ObjectCount" => stat.object_count = trimmed.parse().unwrap_or(0),
                        "MultipartUploadCount" => {
                            stat.multipart_upload_count = trimmed.parse().ok()
                        }
                        "ArchiveStorage" => stat.archive_storage_bytes = trimmed.parse().ok(),
                        "StandardStorage" => stat.standard_storage_bytes = trimmed.parse().ok(),
                        "StandardObjectCount" => stat.standard_object_count = trimmed.parse().ok(),
                        "InfrequentAccessStorage" => stat.ia_storage_bytes = trimmed.parse().ok(),
                        "InfrequentAccessObjectCount" => {
                            stat.ia_object_count = trimmed.parse().ok()
                        }
                        "ArchiveObjectCount" => stat.archive_object_count = trimmed.parse().ok(),
                        "ColdArchiveStorage" => {
                            stat.cold_archive_storage_bytes = trimmed.parse().ok()
                        }
                        "ColdArchiveObjectCount" => {
                            stat.cold_archive_object_count = trimmed.parse().ok()
                        }
                        "DeepColdArchiveStorage" => {
                            stat.deep_cold_archive_storage_bytes = trimmed.parse().ok()
                        }
                        "DeepColdArchiveObjectCount" => {
                            stat.deep_cold_archive_object_count = trimmed.parse().ok()
                        }
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(stat)
}

/// Parses Aliyun OSS `<ListCnameResult>` XML (`?cname`).
pub fn parse_aliyun_cnames(xml: &str) -> SdkResult<Vec<CnameInfo>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut out = Vec::new();
    let mut in_cname = false;
    let mut in_cert = false;
    let mut tag = String::new();
    let mut text_buf = String::new();
    let mut cur = CnameInfo::default();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Cname" {
                    in_cname = true;
                    cur = CnameInfo::default();
                } else if in_cname && name == "Certificate" {
                    in_cert = true;
                } else if in_cname {
                    tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_cname => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Certificate" {
                    in_cert = false;
                } else if name == "Cname" && in_cname {
                    if !cur.domain.is_empty() {
                        out.push(std::mem::take(&mut cur));
                    }
                    in_cname = false;
                } else if in_cname && name == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    if in_cert {
                        if tag == "Status" {
                            cur.certificate_status = Some(text);
                        }
                    } else {
                        match tag.as_str() {
                            "Domain" => cur.domain = text,
                            "Status" => cur.status = text,
                            "LastModified" => cur.last_modified = Some(text),
                            _ => {}
                        }
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(out)
}

/// Parses Aliyun OSS `<RefererConfiguration>` XML (`?referer`).
pub fn parse_bucket_referer(xml: &str) -> SdkResult<BucketReferer> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut out = BucketReferer::default();
    let mut in_blacklist = false;
    let mut tag = String::new();
    let mut text_buf = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "RefererBlacklist" {
                    in_blacklist = true;
                } else {
                    tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "RefererBlacklist" {
                    in_blacklist = false;
                } else if name == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    match tag.as_str() {
                        "AllowEmptyReferer" => {
                            out.allow_empty_referer = text.eq_ignore_ascii_case("true");
                        }
                        "AllowTruncateQueryString" => {
                            out.allow_truncate_query_string =
                                Some(text.eq_ignore_ascii_case("true"));
                        }
                        "Referer" if !text.is_empty() => {
                            if in_blacklist {
                                out.referer_blacklist.push(text);
                            } else {
                                out.referer_list.push(text);
                            }
                        }
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(out)
}

/// Parses Aliyun OSS `<ServerSideEncryptionRule>` XML (`?encryption`).
pub fn parse_bucket_encryption(xml: &str) -> SdkResult<Option<BucketEncryption>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut enc = BucketEncryption::default();
    let mut tag = String::new();
    let mut text_buf = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                tag = local_name(e.name().as_ref());
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                if local_name(e.name().as_ref()) == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    match tag.as_str() {
                        "SSEAlgorithm" => enc.sse_algorithm = text,
                        "KMSMasterKeyID" if !text.is_empty() => enc.kms_master_key_id = Some(text),
                        "KMSDataEncryption" if !text.is_empty() => {
                            enc.kms_data_encryption = Some(text);
                        }
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }

    if enc.sse_algorithm.is_empty() {
        Ok(None)
    } else {
        Ok(Some(enc))
    }
}

/// Parses Aliyun OSS `<LifecycleConfiguration>` XML (`?lifecycle`).
pub fn parse_bucket_lifecycle(xml: &str) -> SdkResult<Vec<LifecycleRule>> {
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum SubScope {
        None,
        Expiration,
        Transition,
    }

    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut out = Vec::new();
    let mut in_rule = false;
    let mut sub = SubScope::None;
    let mut tag = String::new();
    let mut text_buf = String::new();
    let mut cur = LifecycleRule::default();
    let mut cur_trans = LifecycleTransition::default();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Rule" {
                    in_rule = true;
                    sub = SubScope::None;
                    cur = LifecycleRule::default();
                } else if in_rule && name == "Expiration" {
                    sub = SubScope::Expiration;
                } else if in_rule && name == "Transition" {
                    sub = SubScope::Transition;
                    cur_trans = LifecycleTransition::default();
                } else if in_rule {
                    tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_rule => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Rule" && in_rule {
                    out.push(std::mem::take(&mut cur));
                    in_rule = false;
                    sub = SubScope::None;
                } else if name == "Expiration" && sub == SubScope::Expiration {
                    sub = SubScope::None;
                } else if name == "Transition" && sub == SubScope::Transition {
                    if !cur_trans.storage_class.is_empty() {
                        cur.transitions.push(std::mem::take(&mut cur_trans));
                    }
                    sub = SubScope::None;
                } else if in_rule && name == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    match (sub, tag.as_str()) {
                        (SubScope::None, "ID") if !text.is_empty() => cur.id = Some(text),
                        (SubScope::None, "Prefix") => cur.prefix = text,
                        (SubScope::None, "Status") => cur.status = text,
                        (SubScope::Expiration, "Days") => {
                            cur.expiration_days = text.parse().ok();
                        }
                        (SubScope::Expiration, "Date")
                        | (SubScope::Expiration, "CreatedBeforeDate")
                            if !text.is_empty() =>
                        {
                            cur.expiration_date = Some(text);
                        }
                        (SubScope::Transition, "Days") => cur_trans.days = text.parse().ok(),
                        (SubScope::Transition, "Date")
                        | (SubScope::Transition, "CreatedBeforeDate")
                            if !text.is_empty() =>
                        {
                            cur_trans.date = Some(text);
                        }
                        (SubScope::Transition, "StorageClass") => cur_trans.storage_class = text,
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(out)
}

/// Parses Aliyun OSS `<Tagging><TagSet><Tag>` XML (`?tagging`).
pub fn parse_bucket_tags(xml: &str) -> SdkResult<Vec<BucketTag>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut out = Vec::new();
    let mut in_tag = false;
    let mut tag = String::new();
    let mut text_buf = String::new();
    let mut cur = BucketTag::default();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Tag" {
                    in_tag = true;
                    cur = BucketTag::default();
                } else if in_tag {
                    tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_tag => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Tag" && in_tag {
                    if !cur.key.is_empty() {
                        out.push(std::mem::take(&mut cur));
                    }
                    in_tag = false;
                } else if in_tag && name == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    match tag.as_str() {
                        "Key" => cur.key = text,
                        "Value" => cur.value = text,
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(out)
}

/// Parses Aliyun OSS `<MetaQueryStatus>` XML (`?metaQuery`).
pub fn parse_meta_query_status(xml: &str) -> SdkResult<Option<MetaQueryStatus>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut status = MetaQueryStatus::default();
    let mut tag = String::new();
    let mut text_buf = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                tag = local_name(e.name().as_ref());
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                if local_name(e.name().as_ref()) == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    match tag.as_str() {
                        "State" => status.state = text,
                        "Phase" if !text.is_empty() => status.phase = Some(text),
                        "CreateTime" if !text.is_empty() => status.create_time = Some(text),
                        "UpdateTime" if !text.is_empty() => status.update_time = Some(text),
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }

    if status.state.is_empty() {
        Ok(None)
    } else {
        Ok(Some(status))
    }
}

/// Serializes Aliyun OSS `DoMetaQuery` aggregation request XML (`POST ?metaQuery&comp=query`).
pub fn build_meta_query_dir_stats_xml(prefix: &str) -> SdkResult<String> {
    let mut w = Writer::new(Cursor::new(Vec::new()));
    w.write_event(Event::Start(BytesStart::new("MetaQuery")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    write_text_elem(&mut w, "MaxResults", "1")?;

    let trimmed = prefix.trim_start_matches('/');
    if !trimmed.is_empty() {
        let query_json = serde_json::json!({
            "Field": "Filename",
            "Value": trimmed,
            "Operation": "prefix"
        })
        .to_string();
        write_text_elem(&mut w, "Query", &query_json)?;
    }

    w.write_event(Event::Start(BytesStart::new("Aggregations")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    for (field, op) in [
        ("Size", "sum"),
        ("Size", "count"),
        ("OSSStorageClass", "group"),
    ] {
        w.write_event(Event::Start(BytesStart::new("Aggregation")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
        write_text_elem(&mut w, "Field", field)?;
        write_text_elem(&mut w, "Operation", op)?;
        w.write_event(Event::End(BytesEnd::new("Aggregation")))
            .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    }
    w.write_event(Event::End(BytesEnd::new("Aggregations")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;

    w.write_event(Event::End(BytesEnd::new("MetaQuery")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    String::from_utf8(w.into_inner().into_inner()).map_err(|e| SdkError::XmlParse(e.to_string()))
}

/// Parses Aliyun OSS `DoMetaQuery` aggregation response XML into `DirectoryStats`.
pub fn parse_meta_query_dir_stats(xml: &str, norm_prefix: &str) -> SdkResult<DirectoryStats> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut in_agg = false;
    let mut in_group = false;
    let mut tag = String::new();
    let mut text_buf = String::new();

    let mut agg_field = String::new();
    let mut agg_op = String::new();
    let mut agg_value = String::new();
    let mut group_value = String::new();
    let mut group_count: u64 = 0;

    let mut total_bytes: u64 = 0;
    let mut object_count: u64 = 0;
    let mut by_storage_class: Vec<StorageClassStat> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Aggregation" {
                    in_agg = true;
                    in_group = false;
                    agg_field.clear();
                    agg_op.clear();
                    agg_value.clear();
                } else if in_agg && name == "Group" {
                    in_group = true;
                    group_value.clear();
                    group_count = 0;
                } else if in_agg {
                    tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_agg => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Group" && in_group {
                    if !group_value.is_empty() && agg_field == "OSSStorageClass" {
                        by_storage_class.push(StorageClassStat {
                            storage_class: std::mem::take(&mut group_value),
                            object_count: group_count,
                            total_bytes: 0,
                        });
                    }
                    in_group = false;
                } else if name == "Aggregation" && in_agg {
                    match (agg_field.as_str(), agg_op.as_str()) {
                        ("Size", "sum") => total_bytes = agg_value.parse().unwrap_or(0),
                        ("Size", "count") => object_count = agg_value.parse().unwrap_or(0),
                        _ => {}
                    }
                    in_agg = false;
                    in_group = false;
                } else if in_agg && name == tag {
                    let text = std::mem::take(&mut text_buf).trim().to_string();
                    if in_group {
                        match tag.as_str() {
                            "Value" => group_value = text,
                            "Count" => group_count = text.parse().unwrap_or(0),
                            _ => {}
                        }
                    } else {
                        match tag.as_str() {
                            "Field" => agg_field = text,
                            "Operation" => agg_op = text,
                            "Value" => agg_value = text,
                            _ => {}
                        }
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }

    by_storage_class.sort_by(|a, b| {
        b.object_count
            .cmp(&a.object_count)
            .then_with(|| a.storage_class.cmp(&b.storage_class))
    });

    Ok(DirectoryStats {
        prefix: norm_prefix.to_string(),
        object_count,
        total_bytes,
        subdir_count: 0,
        truncated: false,
        by_storage_class,
        source: Some("meta_query".to_string()),
    })
}

/// Serializes Aliyun/S3 `<RestoreRequest><Days>N</Days></RestoreRequest>`.
pub fn build_restore_xml(days: u32) -> SdkResult<String> {
    let mut w = Writer::new(Cursor::new(Vec::new()));
    w.write_event(Event::Start(BytesStart::new("RestoreRequest")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    write_text_elem(&mut w, "Days", &days.clamp(1, 30).to_string())?;
    w.write_event(Event::End(BytesEnd::new("RestoreRequest")))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    String::from_utf8(w.into_inner().into_inner()).map_err(|e| SdkError::XmlParse(e.to_string()))
}

/// Parses both Aliyun OSS `<AccessControlPolicy><AccessControlList><Grant>...</Grant>`
/// and S3 `<Grant><Grantee><URI>...AllUsers</URI></Grantee><Permission>...</Permission></Grant>`.
pub fn parse_object_acl(xml: &str) -> SdkResult<Option<BucketAcl>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut has_acl_list = false;
    let mut in_grant = false;
    let mut tag = String::new();
    let mut text_buf = String::new();
    let mut direct_grant = None::<BucketAcl>;
    let mut grant_uri = String::new();
    let mut grant_perm = String::new();
    let mut saw_nested_grant = false;
    let mut all_users_read = false;
    let mut all_users_write = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "AccessControlList" {
                    has_acl_list = true;
                } else if name == "Grant" {
                    in_grant = true;
                    grant_uri.clear();
                    grant_perm.clear();
                    saw_nested_grant = false;
                    tag = name;
                } else if in_grant {
                    saw_nested_grant = true;
                    tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_grant => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Grant" && in_grant {
                    let direct = std::mem::take(&mut text_buf).trim().to_string();
                    if !saw_nested_grant && !direct.is_empty() {
                        direct_grant = Some(BucketAcl::from_wire(&direct));
                    } else if grant_uri.ends_with("/AllUsers") {
                        match grant_perm.trim() {
                            "WRITE" | "FULL_CONTROL" => all_users_write = true,
                            "READ" => all_users_read = true,
                            _ => {}
                        }
                    }
                    in_grant = false;
                } else if in_grant && name == tag {
                    let val = std::mem::take(&mut text_buf).trim().to_string();
                    match tag.as_str() {
                        "URI" => grant_uri = val,
                        "Permission" => grant_perm = val,
                        _ => {}
                    }
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }

    if let Some(acl) = direct_grant {
        return Ok(Some(acl));
    }
    if all_users_write {
        return Ok(Some(BucketAcl::PublicReadWrite));
    }
    if all_users_read {
        return Ok(Some(BucketAcl::PublicRead));
    }
    if has_acl_list {
        return Ok(Some(BucketAcl::Private));
    }
    Ok(None)
}

fn parse_single_tag(xml: &str, target: &str) -> SdkResult<Option<String>> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut tag = String::new();
    let mut text_buf = String::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                tag = local_name(e.name().as_ref());
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if tag == target => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                if tag == target && local_name(e.name().as_ref()) == target {
                    return Ok(Some(std::mem::take(&mut text_buf).trim().to_string()));
                }
                tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }
    Ok(None)
}

fn write_text_elem<W: std::io::Write>(w: &mut Writer<W>, name: &str, val: &str) -> SdkResult<()> {
    w.write_event(Event::Start(BytesStart::new(name)))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    w.write_event(Event::Text(BytesText::new(val)))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    w.write_event(Event::End(BytesEnd::new(name)))
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    Ok(())
}

pub(crate) fn local_name(raw: &str) -> String {
    match raw.rsplit_once(':') {
        Some((_, suffix)) => suffix.to_string(),
        None => raw.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_list_objects_dirs_and_files() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <Name>demo</Name>
  <Prefix>docs/</Prefix>
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>tok-2</NextContinuationToken>
  <CommonPrefixes><Prefix>docs/sub/</Prefix></CommonPrefixes>
  <Contents>
    <Key>docs/</Key>
    <Size>0</Size>
  </Contents>
  <Contents>
    <Key>docs/readme.md</Key>
    <LastModified>2026-12-01T10:00:00.000Z</LastModified>
    <ETag>"abc123"</ETag>
    <Size>512</Size>
    <StorageClass>Standard</StorageClass>
  </Contents>
</ListBucketResult>"#;

        let page = parse_list_objects(xml, "demo", "docs/").unwrap();
        assert!(page.is_truncated);
        assert_eq!(page.next_continuation_token.as_deref(), Some("tok-2"));
        assert_eq!(page.items.len(), 2);
        assert!(page.items[0].is_dir);
        assert_eq!(page.items[0].name, "sub");
        assert!(!page.items[1].is_dir);
        assert_eq!(page.items[1].name, "readme.md");
        assert_eq!(page.items[1].size, 512);
        assert_eq!(page.items[1].etag.as_deref(), Some("abc123"));
    }

    #[test]
    fn parses_xml_entities_in_object_keys() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <Prefix>docs/</Prefix>
  <CommonPrefixes><Prefix>docs/R&amp;D &lt;2026&gt;/</Prefix></CommonPrefixes>
  <Contents>
    <Key>docs/a &amp; b &lt;v1&gt; &#38; c.txt</Key>
    <Size>42</Size>
    <ETag>&quot;deadbeef&quot;</ETag>
  </Contents>
</ListBucketResult>"#;

        let page = parse_list_objects(xml, "demo", "docs/").unwrap();
        assert_eq!(page.items.len(), 2);
        assert_eq!(page.items[0].key, "docs/R&D <2026>/");
        assert_eq!(page.items[0].name, "R&D <2026>");
        assert_eq!(page.items[1].key, "docs/a & b <v1> & c.txt");
        assert_eq!(page.items[1].name, "a & b <v1> & c.txt");
        assert_eq!(page.items[1].etag.as_deref(), Some("deadbeef"));
    }

    #[test]
    fn roundtrips_cors_configuration_xml() {
        let rule = CorsRule {
            id: Some("allow-web".into()),
            allowed_origins: vec!["https://app.example.com".into()],
            allowed_methods: vec!["GET".into(), "PUT".into()],
            allowed_headers: vec!["*".into()],
            expose_headers: vec!["ETag".into()],
            max_age_seconds: Some(600),
        };
        let xml = build_cors_rules_xml(std::slice::from_ref(&rule)).unwrap();
        let parsed = parse_cors_rules(&xml).unwrap();
        assert_eq!(parsed, vec![rule]);
    }

    #[test]
    fn parses_aliyun_bucket_info_acl_region_versioning_and_endpoints() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<BucketInfo>
  <Bucket>
    <Name>demo-media-bucket</Name>
    <Location>oss-cn-hangzhou</Location>
    <CreationDate>2026-09-20T12:02:00.000Z</CreationDate>
    <ExtranetEndpoint>oss-cn-hangzhou.aliyuncs.com</ExtranetEndpoint>
    <IntranetEndpoint>oss-cn-hangzhou-internal.aliyuncs.com</IntranetEndpoint>
    <AccessControlList><Grant>public-read</Grant></AccessControlList>
    <StorageClass>Standard</StorageClass>
    <DataRedundancyType>LRS</DataRedundancyType>
    <Versioning>Enabled</Versioning>
    <BlockPublicAccess>false</BlockPublicAccess>
    <TransferAcceleration>Disabled</TransferAcceleration>
  </Bucket>
</BucketInfo>"#;
        let info = parse_aliyun_bucket_info(xml).unwrap();
        assert_eq!(info.name, "demo-media-bucket");
        assert_eq!(info.location.as_deref(), Some("oss-cn-hangzhou"));
        assert_eq!(info.acl, Some(BucketAcl::PublicRead));
        assert_eq!(info.storage_class.as_deref(), Some("Standard"));
        assert_eq!(info.data_redundancy_type.as_deref(), Some("LRS"));
        assert_eq!(info.versioning.as_deref(), Some("Enabled"));
        assert_eq!(info.block_public_access, Some(false));
        assert_eq!(info.transfer_acceleration, Some(false));
        assert_eq!(
            info.extranet_endpoint.as_deref(),
            Some("oss-cn-hangzhou.aliyuncs.com")
        );
        assert_eq!(
            info.intranet_endpoint.as_deref(),
            Some("oss-cn-hangzhou-internal.aliyuncs.com")
        );
    }

    #[test]
    fn parses_aliyun_and_s3_object_acls() {
        let oss_default = "<AccessControlPolicy><AccessControlList><Grant>default</Grant></AccessControlList></AccessControlPolicy>";
        assert_eq!(
            parse_object_acl(oss_default).unwrap(),
            Some(BucketAcl::Default)
        );

        let oss_pub = "<AccessControlPolicy><AccessControlList><Grant>public-read</Grant></AccessControlList></AccessControlPolicy>";
        assert_eq!(
            parse_object_acl(oss_pub).unwrap(),
            Some(BucketAcl::PublicRead)
        );

        let s3_priv = r#"<AccessControlPolicy><AccessControlList><Grant><Grantee><ID>owner</ID></Grantee><Permission>FULL_CONTROL</Permission></Grant></AccessControlList></AccessControlPolicy>"#;
        assert_eq!(parse_object_acl(s3_priv).unwrap(), Some(BucketAcl::Private));

        let s3_pub_read = r#"<AccessControlPolicy><AccessControlList><Grant><Grantee><URI>http://acs.amazonaws.com/groups/global/AllUsers</URI></Grantee><Permission>READ</Permission></Grant></AccessControlList></AccessControlPolicy>"#;
        assert_eq!(
            parse_object_acl(s3_pub_read).unwrap(),
            Some(BucketAcl::PublicRead)
        );

        let s3_pub_rw = r#"<AccessControlPolicy><AccessControlList><Grant><Grantee><URI>http://acs.amazonaws.com/groups/global/AllUsers</URI></Grantee><Permission>FULL_CONTROL</Permission></Grant></AccessControlList></AccessControlPolicy>"#;
        assert_eq!(
            parse_object_acl(s3_pub_rw).unwrap(),
            Some(BucketAcl::PublicReadWrite)
        );
    }

    #[test]
    fn parses_aliyun_bucket_stat_and_governance_and_meta_query_xml() {
        let stat_xml = r#"<BucketStat>
            <Storage>13107200</Storage>
            <ObjectCount>42</ObjectCount>
            <MultipartUploadCount>1</MultipartUploadCount>
            <StandardStorage>10485760</StandardStorage>
            <StandardObjectCount>30</StandardObjectCount>
            <InfrequentAccessStorage>2621440</InfrequentAccessStorage>
            <InfrequentAccessObjectCount>12</InfrequentAccessObjectCount>
            <ArchiveStorage>0</ArchiveStorage>
            <ArchiveObjectCount>0</ArchiveObjectCount>
            <ColdArchiveStorage>0</ColdArchiveStorage>
            <ColdArchiveObjectCount>0</ColdArchiveObjectCount>
            <DeepColdArchiveStorage>0</DeepColdArchiveStorage>
            <DeepColdArchiveObjectCount>0</DeepColdArchiveObjectCount>
        </BucketStat>"#;
        let stat = parse_aliyun_bucket_stat(stat_xml).unwrap();
        assert_eq!(stat.standard_storage_bytes, Some(10_485_760));
        assert_eq!(stat.standard_object_count, Some(30));
        assert_eq!(stat.ia_storage_bytes, Some(2_621_440));
        assert_eq!(stat.ia_object_count, Some(12));
        assert_eq!(stat.archive_object_count, Some(0));

        let ref_xml = r#"<RefererConfiguration>
            <AllowEmptyReferer>false</AllowEmptyReferer>
            <AllowTruncateQueryString>true</AllowTruncateQueryString>
            <RefererList><Referer>https://*.example.com</Referer></RefererList>
            <RefererBlacklist><Referer>https://evil.example.com</Referer></RefererBlacklist>
        </RefererConfiguration>"#;
        let referer = parse_bucket_referer(ref_xml).unwrap();
        assert!(!referer.allow_empty_referer);
        assert_eq!(referer.allow_truncate_query_string, Some(true));
        assert_eq!(referer.referer_list, vec!["https://*.example.com"]);
        assert_eq!(referer.referer_blacklist, vec!["https://evil.example.com"]);

        let enc_xml = r#"<ServerSideEncryptionRule><ApplyServerSideEncryptionByDefault><SSEAlgorithm>KMS</SSEAlgorithm><KMSMasterKeyID>key-123</KMSMasterKeyID><KMSDataEncryption>SM4</KMSDataEncryption></ApplyServerSideEncryptionByDefault></ServerSideEncryptionRule>"#;
        let enc = parse_bucket_encryption(enc_xml).unwrap().unwrap();
        assert_eq!(enc.sse_algorithm, "KMS");
        assert_eq!(enc.kms_master_key_id.as_deref(), Some("key-123"));
        assert_eq!(enc.kms_data_encryption.as_deref(), Some("SM4"));

        let lc_xml = r#"<LifecycleConfiguration><Rule><ID>clean-tmp</ID><Prefix>tmp/</Prefix><Status>Enabled</Status><Expiration><Days>30</Days></Expiration><Transition><Days>7</Days><StorageClass>IA</StorageClass></Transition></Rule></LifecycleConfiguration>"#;
        let rules = parse_bucket_lifecycle(lc_xml).unwrap();
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0].id.as_deref(), Some("clean-tmp"));
        assert_eq!(rules[0].prefix, "tmp/");
        assert_eq!(rules[0].expiration_days, Some(30));
        assert_eq!(rules[0].transitions.len(), 1);
        assert_eq!(rules[0].transitions[0].days, Some(7));
        assert_eq!(rules[0].transitions[0].storage_class, "IA");

        let tag_xml =
            r#"<Tagging><TagSet><Tag><Key>env</Key><Value>prod</Value></Tag></TagSet></Tagging>"#;
        let tags = parse_bucket_tags(tag_xml).unwrap();
        assert_eq!(
            tags,
            vec![BucketTag {
                key: "env".into(),
                value: "prod".into()
            }]
        );

        let mq_status_xml = r#"<MetaQueryStatus><State>Running</State><Phase>IncrementalScanning</Phase><CreateTime>2026-12-01T00:00:00Z</CreateTime><UpdateTime>2026-12-07T00:00:00Z</UpdateTime></MetaQueryStatus>"#;
        let mq = parse_meta_query_status(mq_status_xml).unwrap().unwrap();
        assert_eq!(mq.state, "Running");
        assert_eq!(mq.phase.as_deref(), Some("IncrementalScanning"));

        let mq_req = build_meta_query_dir_stats_xml("frontend/chat_mode/").unwrap();
        assert!(mq_req.contains("&quot;Operation&quot;:&quot;prefix&quot;"));
        assert!(mq_req.contains("frontend/chat_mode/"));

        let mq_res = r#"<MetaQuery>
            <Aggregations>
                <Aggregation><Field>Size</Field><Operation>sum</Operation><Value>3410</Value></Aggregation>
                <Aggregation><Field>Size</Field><Operation>count</Operation><Value>10</Value></Aggregation>
                <Aggregation>
                    <Field>OSSStorageClass</Field>
                    <Operation>group</Operation>
                    <Groups>
                        <Group><Value>IA</Value><Count>2</Count></Group>
                        <Group><Value>Standard</Value><Count>8</Count></Group>
                    </Groups>
                </Aggregation>
            </Aggregations>
        </MetaQuery>"#;
        let dir_stats = parse_meta_query_dir_stats(mq_res, "frontend/chat_mode/").unwrap();
        assert_eq!(dir_stats.object_count, 10);
        assert_eq!(dir_stats.total_bytes, 3410);
        assert_eq!(dir_stats.source.as_deref(), Some("meta_query"));
        assert_eq!(dir_stats.by_storage_class[0].storage_class, "Standard");
        assert_eq!(dir_stats.by_storage_class[0].object_count, 8);
    }
}
