use crate::{
    coverage::{Camera, AREAS},
    junctions::{route_layout, RouteCounts},
    processing::Input,
};
use rumqttc::{AsyncClient, Event, Incoming, MqttOptions, QoS, SubscribeReasonCode};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, time::Duration};
use tokio::sync::mpsc;

pub struct Config {
    pub host: String,
    pub port: u16,
    pub topic_prefix: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct CameraReport {
    pub captured_at_ms: u64,
    pub areas: BTreeMap<String, u32>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub routes: RouteCounts,
}

pub struct Publisher {
    client: AsyncClient,
    topic_prefix: String,
}

impl Publisher {
    pub fn publish(
        &self,
        camera: &Camera,
        captured_at_ms: u64,
        counts: &[u32; AREAS.len()],
        routes: &RouteCounts,
    ) {
        let report = CameraReport {
            captured_at_ms,
            areas: camera
                .areas
                .iter()
                .map(|&area| (AREAS[area].into(), counts[area]))
                .collect(),
            routes: routes
                .iter()
                .filter(|(face, _)| {
                    route_layout(face).is_some_and(|(source, _)| source == camera.id)
                })
                .map(|(face, counts)| (face.clone(), counts.clone()))
                .collect(),
        };
        let payload = serde_json::to_vec(&report).expect("camera report is serializable");
        let topic = format!("{}/{}/occupancy", self.topic_prefix, camera.id);
        if let Err(error) = self
            .client
            .try_publish(topic, QoS::AtLeastOnce, false, payload)
        {
            eprintln!("MQTT camera publish could not be queued: {error}");
        }
    }
}

pub fn connect(config: Config, input: mpsc::Sender<Input>) -> Publisher {
    let mut options = MqttOptions::new(
        format!("wayfinder-camera-{}-{}", std::process::id(), crate::now_ms()),
        config.host,
        config.port,
    );
    options.set_keep_alive(Duration::from_secs(10));
    options.set_max_packet_size(4096, 4096);
    let (client, mut connection) = AsyncClient::new(options, 32);
    let subscribe_client = client.clone();
    let prefix = config.topic_prefix.clone();
    let filter = format!("{prefix}/+/occupancy");

    tokio::spawn(async move {
        loop {
            let event = match connection.poll().await {
                Ok(Event::Incoming(Incoming::ConnAck(_))) => {
                    if let Err(error) = subscribe_client.try_subscribe(&filter, QoS::AtLeastOnce) {
                        eprintln!("MQTT camera subscription failed: {error}");
                    }
                    continue;
                }
                Ok(Event::Incoming(Incoming::SubAck(ack))) => {
                    let ready = !ack.return_codes.contains(&SubscribeReasonCode::Failure);
                    if !ready {
                        eprintln!("MQTT broker rejected the camera subscription");
                    }
                    Input::Broker(ready)
                }
                Ok(Event::Incoming(Incoming::Publish(message))) => {
                    let Some(camera) = message
                        .topic
                        .strip_prefix(&prefix)
                        .and_then(|topic| topic.strip_prefix('/'))
                        .and_then(|topic| topic.strip_suffix("/occupancy"))
                    else {
                        continue;
                    };
                    match serde_json::from_slice::<CameraReport>(&message.payload) {
                        Ok(report) => Input::Report(camera.into(), report),
                        Err(error) => {
                            eprintln!("Invalid MQTT camera frame: {error}");
                            continue;
                        }
                    }
                }
                Ok(_) => continue,
                Err(error) => {
                    eprintln!("MQTT camera connection: {error}. Retrying.");
                    if input.send(Input::Broker(false)).await.is_err() {
                        break;
                    }
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };
            if input.send(event).await.is_err() {
                break;
            }
        }
    });

    Publisher {
        client,
        topic_prefix: config.topic_prefix,
    }
}
