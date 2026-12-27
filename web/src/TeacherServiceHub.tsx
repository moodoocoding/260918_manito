import { teacherServiceCatalog, type TeacherPage } from "./teacherNavigation";
import { WorldButton, WorldPixelIcon } from "./WorldPage";

export function TeacherServiceHub({ onOpen }: { onOpen: (page: TeacherPage) => void }) {
  const activeServices = teacherServiceCatalog.filter((service) => service.operational);
  const pendingServices = teacherServiceCatalog.filter((service) => !service.operational);

  return (
    <section className="teacher-service-hub" aria-labelledby="teacher-services-title">
      <header className="teacher-service-heading">
        <div>
          <span className="world-badge world-badge--active">서비스 모음</span>
          <h2 id="teacher-services-title" data-teacher-page-title tabIndex={-1}>
            우리 반 운영을 한곳에서
          </h2>
          <p>공통 학생 명부와 입장 카드는 한 번만 관리하고, 교실 활동은 아래 퀘스트 보드에서 바로 열어요.</p>
        </div>
      </header>

      <div className="teacher-hub-quick-strip" role="region" aria-label="학급 공통 빠른 이동">
        <div className="teacher-hub-quick-card">
          <WorldPixelIcon name="desk" size="xs" />
          <div className="teacher-hub-quick-copy">
            <strong>학생·입장 카드 관리</strong>
            <span>명단 등록, 4자리 카드 출력·재발급</span>
          </div>
          <WorldButton variant="secondary" onClick={() => onOpen("students")}>
            카드 관리
          </WorldButton>
        </div>
        <div className="teacher-hub-quick-card">
          <WorldPixelIcon name="book" size="xs" />
          <div className="teacher-hub-quick-copy">
            <strong>서비스 켜기/끄기 설정</strong>
            <span>학급 정보, 코드 변경, 학생 화면 노출 설정</span>
          </div>
          <WorldButton variant="secondary" onClick={() => onOpen("settings")}>
            설정하기
          </WorldButton>
        </div>
      </div>

      {activeServices.length > 0 && (
        <div className="teacher-service-section">
          <div className="teacher-service-section-head">
            <h3>운영 중인 서비스</h3>
            <span className="world-badge world-badge--active">{activeServices.length}개 이용 가능</span>
          </div>
          <div className="teacher-service-grid">
            {activeServices.map((service) => (
              <article key={service.id} className="teacher-service-card teacher-service-card--available">
                <div className="teacher-service-card-top">
                  <div className="teacher-service-card-icon">
                    <WorldPixelIcon name={service.icon} size="small" />
                  </div>
                  <div className="teacher-service-card-head">
                    <span className="world-badge world-badge--active">운영 중 · {service.status}</span>
                    <h3>{service.title}</h3>
                  </div>
                </div>
                <p className="teacher-service-card-desc">{service.description}</p>
                <div className="teacher-service-card-footer">
                  <WorldButton
                    variant="primary"
                    aria-label={`${service.action} · ${service.title}`}
                    onClick={() => onOpen(service.page)}
                  >
                    {service.action}
                  </WorldButton>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {pendingServices.length > 0 && (
        <div className="teacher-service-section">
          <div className="teacher-service-section-head">
            <h3>연결 준비 중인 서비스</h3>
            <span className="world-badge world-badge--muted">{pendingServices.length}개 준비 중</span>
          </div>
          <div className="teacher-service-grid">
            {pendingServices.map((service) => (
              <article key={service.id} className="teacher-service-card teacher-service-card--pending">
                <div className="teacher-service-card-top">
                  <div className="teacher-service-card-icon">
                    <WorldPixelIcon name={service.icon} size="small" />
                  </div>
                  <div className="teacher-service-card-head">
                    <span className="world-badge world-badge--muted">준비 중 · {service.status}</span>
                    <h3>{service.title}</h3>
                  </div>
                </div>
                <p className="teacher-service-card-desc">{service.description}</p>
                <div className="teacher-service-card-footer">
                  <WorldButton
                    variant="secondary"
                    aria-label={`${service.action} · ${service.title}`}
                    onClick={() => onOpen(service.page)}
                  >
                    {service.action}
                  </WorldButton>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function TeacherServiceConnection({ page, onOpen }: { page: TeacherPage; onOpen: (page: TeacherPage) => void }) {
  const service = teacherServiceCatalog.find((item) => item.page === page);
  if (!service?.connection) return null;
  return (
    <section className="panel teacher-service-connection" aria-labelledby="teacher-connection-title">
      <header className="teacher-service-heading teacher-service-connection-head">
        <div className="teacher-service-card-icon">
          <WorldPixelIcon name={service.icon} size="small" />
        </div>
        <div>
          <span className="world-badge world-badge--muted">준비 중 · {service.status}</span>
          <h2 id="teacher-connection-title" data-teacher-page-title tabIndex={-1}>
            {service.title}
          </h2>
          <p>{service.description}</p>
        </div>
      </header>
      <div className="teacher-service-grid">
        <section className="teacher-connection-box" aria-labelledby="teacher-student-capabilities">
          <h3 id="teacher-student-capabilities">
            {service.id === "teacher-mailbox" ? "준비된 학생 화면" : "학생 화면에서 제공하는 기능"}
          </h3>
          <ul>
            {service.connection.studentFeatures.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>
          <p className="field-help">학생 기능의 제공 범위예요. 현재 학급의 설정·접수 현황을 조회한 결과는 아니에요.</p>
        </section>
        <section className="teacher-connection-box" aria-labelledby="teacher-missing-capabilities">
          <h3 id="teacher-missing-capabilities">선생님 방에 연결할 관리 기능</h3>
          <ul>
            {service.connection.missingManagement.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>
          <p className="field-help">아직 이곳에서는 해당 설정을 조회하거나 변경할 수 없어요.</p>
        </section>
      </div>
      <div className="actions">
        <WorldButton onClick={() => onOpen("services")}>서비스 모음으로</WorldButton>
        <WorldButton variant="secondary" onClick={() => onOpen("students")}>
          공통 학생·입장 카드 관리
        </WorldButton>
      </div>
    </section>
  );
}
