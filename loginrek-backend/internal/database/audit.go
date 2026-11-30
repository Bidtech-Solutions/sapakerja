package database

import (
	"encoding/json"

	"loginrek-backend/internal/domain"

	"gorm.io/gorm"
)

// RecordAudit menyimpan catatan audit log secara terstruktur (PRD 9 & 12).
func RecordAudit(db *gorm.DB, actorUserID uint, companyID *uint, scope, action, targetType, targetID, ipAddress string, metadata any) error {
	metaStr := ""
	if metadata != nil {
		if b, err := json.Marshal(metadata); err == nil {
			metaStr = string(b)
		}
	}
	entry := domain.AuditLog{
		ActorUserID:  actorUserID,
		CompanyID:    companyID,
		Scope:        scope,
		Action:       action,
		TargetType:   targetType,
		TargetID:     targetID,
		MetadataJSON: metaStr,
		IPAddress:    ipAddress,
	}
	return db.Create(&entry).Error
}
